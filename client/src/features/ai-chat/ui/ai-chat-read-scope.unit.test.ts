import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  AI_CHAT_AUTO_MODEL_ID,
  type ChatMessageEntity,
} from "@app/common/features/ai-chat/types";
import type { AiRuntimeModel } from "@app/common/features/ai-runtime/types";
import { createStoredReferenceToken } from "@app/common/features/core/utils/ai/reference-tokens";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { AiRuntimeClientService } from "@/features/ai-runtime/services/ai-runtime-client-service";
import { createEditorVoiceInputs } from "@/features/app-runtime/ui/create-editor-voice-inputs";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { buildReferenceRuntime } from "@/features/editor/utils/reference-utils";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { AIChatLogic } from "./ai-chat-logic";
import {
  buildPersistedSteveJobsThread,
  buildProviderRuntimeSettings,
  PROVIDER_CONNECTION,
  PROVIDER_CONNECTION_ID,
  PROVIDER_MODEL,
  PROVIDER_MODEL_ID,
} from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { steveJobsDConferenceLocalhostUserMessage } from "./test-fixtures/steve-jobs-d-conference-localhost-copy";

const OTHER_MODEL: AiRuntimeModel = {
  ...PROVIDER_MODEL,
  id: "gpt-6.1-terra-mini",
  name: "gpt-6.1-terra-mini",
  isDefault: false,
};
const THREAD_READ = "get_accessible_chat_thread_with_references";
const CITATION_READ = "get_content_entities";
const CATALOG_READ = "list_available_openrouter_models";

function buildReply(threadId: string, text: string): ChatMessageEntity {
  const reply = buildPersistedSteveJobsThread().messages[1];
  return {
    ...reply,
    id: `${threadId}:assistant:2`,
    content: { ...reply.content, parts: [{ type: "text", text }] },
  };
}

/** The provider runtime server. A test can hold its next answer to a path. */
function createProviderServer() {
  const requests: string[] = [];
  const gates = new Map<string, { reach: () => void; open: Promise<void> }>();
  const answers: Record<string, unknown> = {
    connections: { connections: [PROVIDER_CONNECTION] },
    models: { models: [PROVIDER_MODEL, OTHER_MODEL] },
    refresh: { models: [PROVIDER_MODEL, OTHER_MODEL] },
    selection: {
      selection: {
        connection: PROVIDER_CONNECTION,
        modelId: PROVIDER_MODEL_ID,
      },
    },
  };
  const service = new AiRuntimeClientService({
    baseUrl: "http://127.0.0.1:18084",
    getAccessToken: async () => "test-access-token",
    fetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : input);
      const path = url.pathname.split("/").at(-1)!;
      requests.push(path);
      const gate = gates.get(path);
      gates.delete(path);
      gate?.reach();
      await gate?.open;
      return Response.json(answers[path] ?? {});
    },
  });
  const holdNext = (path: string) => {
    const reached = Promise.withResolvers<void>();
    const open = Promise.withResolvers<void>();
    gates.set(path, { reach: reached.resolve, open: open.promise });
    onTestFinished(() => open.resolve());
    return { reached: reached.promise, release: open.resolve };
  };
  return { service, requests, holdNext };
}

/** The chat on the real background modules and the in-process database. */
async function openChat(options?: { signedOut?: boolean }) {
  const app = await setupSharedReadApp(options);
  vi.stubGlobal("requestAnimationFrame", window.requestAnimationFrame);
  vi.stubGlobal("cancelAnimationFrame", window.cancelAnimationFrame);
  const { sql, globalLogic, bgModules } = app;
  const server = createProviderServer();
  app.services.aiRuntime = server.service;
  await sql.query(
    "insert into public.openrouter_models(id,provider,name,supports_tools) values ('openai/gpt-4o','openai','GPT-4o',true) on conflict (id) do nothing",
  );
  const settings = await bgModules.settings.updateSettings(
    buildProviderRuntimeSettings(structuredClone(SETTINGS_CONFIG)),
  );
  await globalLogic.plugins.settings.syncFromUserProfile(
    globalLogic.state.user ?? null,
    settings,
  );
  const logic = new AIChatLogic({
    services: app.uiServices,
    bgModules,
    globalLogic,
    createVoiceInputs: createEditorVoiceInputs,
    initialInputs: {
      events: globalLogic.events,
      uiCapabilities: createAppUICapabilities(),
      buildReferenceRuntime,
      displayContext: "dashboard",
      hasUser: !options?.signedOut,
      hasAuthSession: !options?.signedOut,
    },
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());

  const saveThread = async (owner = app.first) => {
    const id = crypto.randomUUID();
    const thread = buildPersistedSteveJobsThread();
    await app.switchTo(owner);
    await bgModules.aiChat.saveThread(
      {
        ...thread,
        id,
        user_id: owner.user.id,
        agent_state: { ...thread.agent_state, revision: 0 },
        messages: [buildReply(id, "Steve Jobs opens the interview.")],
        referenceContentIds: [],
      },
      false,
    );
    await app.switchTo(app.first);
    return id;
  };
  /** The server stores a reply that cites content without a relationship. */
  const saveCitingReply = (threadId: string) =>
    app.storage.aiChat.persistThreadMessages({
      userId: app.first.user.id,
      threadId,
      messages: JSON.parse(
        JSON.stringify([
          buildReply(threadId, createStoredReferenceToken(crypto.randomUUID())),
        ]),
      ),
    });
  const signInSecond = async () => {
    await app.switchTo(app.second);
    globalLogic.acceptAuthenticatedUser(app.secondUser);
  };
  const storedModelIds = async () => {
    const { rows } = await sql.query<{ models: AiRuntimeModel[] }>(
      "select settings #> array[$2, 'providerRuntime', 'connections', $3, 'availableModels'] as models from public.user_profiles where id = $1",
      [app.first.user.id, SETTINGS_CONFIG.aiChat.id, PROVIDER_CONNECTION_ID],
    );
    return rows[0].models.map((model) => model.id);
  };
  return {
    ...app,
    logic,
    server,
    saveThread,
    saveCitingReply,
    signInSecond,
    storedModelIds,
  };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("AIChatLogic reads when the thread changes", () => {
  it("looks up no citations of a thread that is not open any more", async () => {
    const { logic, holdNext, paths, saveThread, saveCitingReply } =
      await openChat();
    const cited = await saveThread();
    await saveCitingReply(cited);
    const next = await saveThread();
    const read = holdNext(THREAD_READ);
    const leaving = logic.loadThread(cited);
    await read.reached;
    await logic.loadThread(next);
    paths.length = 0;
    read.release();
    await leaving;
    await settled();

    expect(paths).not.toContain(CITATION_READ);
    expect(logic.state).toMatchObject({
      threadId: next,
      threadLoadState: "success",
    });
  });

  it("keeps the new chat when the thread read before it ends late", async () => {
    const { logic, holdNext, saveThread } = await openChat();
    const read = holdNext(THREAD_READ);
    const loading = logic.loadThread(await saveThread());
    await read.reached;
    await logic.createNewThread();
    read.release();
    await loading;

    expect(logic.state.threadId).toBeUndefined();
    expect(logic.state.threadLoadState).toBe("pristine");
  });

  it("shows no links that arrive after the thread changed or the menu closed", async () => {
    const { logic, cloud, saveThread } = await openChat();
    const links = holdCloudCalls(cloud, "list-shared-library-entry-links");
    const threadId = await saveThread();
    await logic.loadThread(threadId);
    const answer = {
      links: [{ contentId: threadId, accessMode: "public_link" }],
    };
    logic.openShareDropdown();
    const first = await links.next();
    await logic.createNewThread();
    expect(logic.state.sharedThreadLinksLoadState).toBe("success");
    logic.openShareDropdown();
    const second = await links.next(1);
    logic.closeShareDropdown();
    first.reply.resolve(answer);
    second.reply.resolve(answer);
    await settled();

    expect(logic.state.sharedThreadLinks).toEqual([]);
    expect(logic.state.sharedThreadLinksLoadState).toBe("success");
  });

  it("discovers no models when the thread changes during the account read", async () => {
    const { logic, server } = await openChat();
    const accounts = server.holdNext("connections");
    const refreshing =
      logic.modelSelection.refreshSelectedModelMetadata("codex");
    await accounts.reached;
    await logic.createNewThread();
    accounts.release();
    await refreshing;

    expect(server.requests).not.toContain("refresh");
    expect(logic.state.providerRuntimeModelsLoadState).toBe("success");
  });

  it("gives the new chat no provider account from a send in the chat before it", async () => {
    const { logic, globalLogic, server } = await openChat();
    // The event chooses an account without a model. Its draft is empty, so
    // it sends nothing.
    await globalLogic.events.emit({
      type: "sendAgentChatMessage",
      providerRuntimeConnectionId: PROVIDER_CONNECTION_ID,
    });
    const selection = server.holdNext("selection");
    const sending = logic.sendMessage(1, {
      queuedContent: steveJobsDConferenceLocalhostUserMessage.content,
      bypassAuthGate: true,
      bypassClientActionGate: true,
    });
    await selection.reached;
    const opening = logic.createNewThread();
    selection.release();
    await Promise.all([opening, sending]);

    expect(logic.state.threadRuntime).toBeUndefined();
    expect(server.requests).not.toContain("executions");
  });
});

describe("AIChatLogic reads when the model changes", () => {
  it("keeps the chosen model when the default model arrives late", async () => {
    const { logic, server } = await openChat();
    await logic.modelSelection.refreshSelectedModelMetadata("codex");
    // Without a chosen model, the chat asks the server for the default.
    await logic.modelSelection.selectModel(AI_CHAT_AUTO_MODEL_ID);
    await logic.createNewThread();
    const selection = server.holdNext("selection");
    const loading = logic.modelSelection.refreshProviderRuntimeConnection();
    await selection.reached;
    await logic.modelSelection.selectModel(
      `provider-runtime:codex:${OTHER_MODEL.id}`,
    );
    selection.release();
    await loading;

    expect(logic.state.modelPreferenceError).toBeNull();
    expect(logic.state.providerRuntimeModelId).toBe(OTHER_MODEL.id);
  });
});

describe("AIChatLogic reads when the account changes", () => {
  it("reads the thread again for the next account", async () => {
    const chat = await openChat();
    const { logic, holdNext } = chat;
    const threadId = await chat.saveThread(chat.second);
    const read = holdNext(THREAD_READ);
    void logic.loadThread(threadId);
    await read.reached;
    await chat.signInSecond();
    read.release();

    await vi.waitFor(() => expect(logic.state.threadLoadState).toBe("success"));
    expect(logic.state.threadId).toBe(threadId);
  });

  it("reads the thread again when the next account signs in after a sign-out", async () => {
    const chat = await openChat();
    const { logic, globalLogic, holdNext } = chat;
    const threadId = await chat.saveThread(chat.second);
    const read = holdNext(THREAD_READ);
    void logic.loadThread(threadId);
    await read.reached;
    globalLogic.setCurrentUser(null);
    read.release();
    await settled();
    expect(logic.state.threadLoadState).toBe("pristine");
    await chat.signInSecond();

    await vi.waitFor(() => expect(logic.state.threadLoadState).toBe("success"));
    expect(logic.state.threadId).toBe(threadId);
  });

  it("follows the account that signs in after the chat opened", async () => {
    const chat = await openChat({ signedOut: true });
    const { logic, globalLogic, firstUser, holdNext } = chat;
    globalLogic.acceptAuthenticatedUser(firstUser);
    const threadId = await chat.saveThread(chat.second);
    const read = holdNext(THREAD_READ);
    void logic.loadThread(threadId);
    await read.reached;
    await chat.signInSecond();
    read.release();

    await vi.waitFor(() => expect(logic.state.threadLoadState).toBe("success"));
    expect(logic.state.threadId).toBe(threadId);
  });

  it("continues a thread read when the first sign-in ends during it", async () => {
    const chat = await openChat({ signedOut: true });
    const { logic, globalLogic, firstUser, holdNext, paths } = chat;
    const threadId = await chat.saveThread();
    const read = holdNext(THREAD_READ);
    const loading = logic.loadThread(threadId);
    await read.reached;
    globalLogic.acceptAuthenticatedUser(firstUser);
    read.release();
    await loading;

    expect(paths.filter((path) => path === THREAD_READ)).toHaveLength(1);
    expect(logic.state.threadLoadState).toBe("success");
  });

  it("shows no catalog of the account that signed out", async () => {
    const { logic, globalLogic, holdNext } = await openChat();
    const catalog = holdNext(CATALOG_READ);
    await logic.modelSelection.refreshSelectedModelMetadata("openrouter");
    const request = await catalog.reached;
    globalLogic.setCurrentUser(null);
    catalog.release();
    await settled();

    expect(request.signal.aborted).toBe(true);
    expect(logic.state.availableModels).toEqual([]);
    expect(logic.state.availableModelsLoadState).toBe("pristine");
  });

  it("saves no models of the account that signed out", async () => {
    const { logic, globalLogic, server, storedModelIds } = await openChat();
    const models = server.holdNext("refresh");
    const refreshing =
      logic.modelSelection.refreshSelectedModelMetadata("codex");
    await models.reached;
    globalLogic.setCurrentUser(null);
    models.release();
    await refreshing;

    expect(await storedModelIds()).toEqual([PROVIDER_MODEL_ID]);
  });

  it("saves the discovered models while the account stays", async () => {
    const { logic, storedModelIds } = await openChat();
    await logic.modelSelection.refreshSelectedModelMetadata("codex");

    expect(await storedModelIds()).toEqual([PROVIDER_MODEL_ID, OTHER_MODEL.id]);
  });
});
