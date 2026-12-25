import { onTestFinished, vi } from "vitest";
import type { ChatMessageEntity } from "@app/common/features/ai-chat/types";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import type { AiExecutionStartRequest } from "@app/common/features/ai-runtime/services/types";
import type { AiRuntimeModel } from "@app/common/features/ai-runtime/types";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { AiRuntimeClientService } from "@/features/ai-runtime/services/ai-runtime-client-service";
import { createEditorVoiceInputs } from "@/features/app-runtime/ui/create-editor-voice-inputs";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import type {
  BaseGlobalUILogicType,
  ExtUIContextType,
} from "@/features/core/live/ui/types";
import { buildReferenceRuntime } from "@/features/editor/utils/reference-utils";
import {
  createServerStorage,
  setupSharedContentScriptApp,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { AIChatLogic } from "../ai-chat-logic";
import {
  buildExecution,
  buildPersistedSteveJobsThread,
  buildProviderRuntimeSettings,
  makeExecutionEvent,
  PROVIDER_CONNECTION,
  PROVIDER_MODEL,
  PROVIDER_MODEL_ID,
} from "./ai-chat-stream-lifecycle-fixtures";

export const OTHER_MODEL: AiRuntimeModel = {
  ...PROVIDER_MODEL,
  id: "gpt-6.1-terra-mini",
  name: "gpt-6.1-terra-mini",
  isDefault: false,
};

function buildReply(threadId: string, text: string): ChatMessageEntity {
  const reply = buildPersistedSteveJobsThread().messages[1];
  return {
    ...reply,
    id: `${threadId}:assistant:2`,
    content: { ...reply.content, parts: [{ type: "text", text }] },
  };
}

function buildThread(userId: string, replyText: string) {
  const id = crypto.randomUUID();
  const thread = buildPersistedSteveJobsThread();
  return {
    ...thread,
    id,
    user_id: userId,
    agent_state: { ...thread.agent_state, revision: 0 },
    messages: [buildReply(id, replyText)],
  };
}

const toCommonJson = (value: unknown): CommonJson =>
  JSON.parse(JSON.stringify(value));

/** A run on the provider runtime server. The test writes its answer. */
interface ProviderRun {
  request: AiExecutionStartRequest;
  answer: ReadableStream<string>;
  write: (text: string) => Promise<void>;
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
  const runs: ProviderRun[] = [];
  const startRun = (request: AiExecutionStartRequest) => {
    const execution = buildExecution(request, crypto.randomUUID());
    const answer = new TransformStream<string, string>();
    const writer = answer.writable.getWriter();
    let sequence = 0;
    runs.push({
      request,
      answer: answer.readable,
      write: async (text) => {
        sequence += 1;
        await writer.write(
          JSON.stringify(
            makeExecutionEvent(execution.id, sequence, {
              type: "message_delta",
              messageId: `${execution.id}:reply`,
              text,
            }),
          ) + "\n",
        );
      },
    });
    return { execution };
  };
  const service = new AiRuntimeClientService({
    baseUrl: "http://127.0.0.1:18084",
    getAccessToken: async () => "test-access-token",
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname.split("/").at(-1)!;
      requests.push(path);
      const gate = gates.get(path);
      gates.delete(path);
      gate?.reach();
      await gate?.open;
      if (path === "executions")
        return Response.json(startRun(await request.json()));
      if (path === "stream")
        return new Response(
          runs.at(-1)!.answer.pipeThrough(new TextEncoderStream()),
        );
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
  return { service, answers, requests, runs, holdNext };
}

interface ChatOptions {
  signedOut?: boolean;
  onAgentSessionChange?: (threadId: string | undefined) => void;
}

type ChatApp = Awaited<ReturnType<typeof setupSharedReadApp>>;

/**
 * Two accounts on the real background modules and the in-process database.
 * The threads are saved before the chat opens.
 */
export const setupChatAccounts = async (
  options?: Parameters<typeof setupSharedReadApp>[0],
) => addChatAccounts(await setupSharedReadApp(options), "dashboard");

/** The same accounts with the chat in the sidebar of the web page `url`. */
export async function setupSidebarChatAccounts(url: string) {
  const { logic, ...app } = await setupSharedContentScriptApp({ url });
  return addChatAccounts({ ...app, globalLogic: logic }, "sidebar");
}

async function addChatAccounts<
  App extends Pick<
    ChatApp,
    "bgModules" | "first" | "modules" | "services" | "sql" | "switchTo"
  > & {
    globalLogic: BaseGlobalUILogicType;
    uiServices: ExtUIContextType["services"];
  },
>(app: App, displayContext: "dashboard" | "sidebar") {
  vi.stubGlobal("requestAnimationFrame", window.requestAnimationFrame);
  vi.stubGlobal("cancelAnimationFrame", window.cancelAnimationFrame);
  const { sql, globalLogic, bgModules, modules } = app;
  const { aiChat } = createServerStorage();
  const server = createProviderServer();
  const { auth } = app.services;
  const { getCurrentUser, getCurrentSession } = auth;
  app.services.aiRuntime = server.service;
  await sql.query(
    "insert into public.openrouter_models(id,provider,name,supports_tools) values ('openai/gpt-4o','openai','GPT-4o',true) on conflict (id) do nothing",
  );
  await bgModules.settings.updateSettings(
    buildProviderRuntimeSettings(structuredClone(SETTINGS_CONFIG)),
  );

  const saveThread = async (
    owner = app.first,
    replyText = "Steve Jobs opens the interview.",
  ) => {
    const { messages, ...thread } = buildThread(owner.user.id, replyText);
    const chat = { userId: owner.user.id, threadId: thread.id };
    await aiChat.persistThreadState({
      ...chat,
      metadata: toCommonJson(thread),
      expectedRevision: 0,
      createdAt: new Date().toISOString(),
      idempotencyKey: crypto.randomUUID(),
    });
    await aiChat.persistThreadMessages({
      ...chat,
      messages: toCommonJson(messages),
    });
    return thread.id;
  };
  const signIn = async (session: typeof app.first) => {
    Object.assign(auth, { getCurrentUser, getCurrentSession });
    await app.switchTo(session);
    await vi.waitFor(() =>
      expect(globalLogic.state.user?.id).toBe(session.user.id),
    );
  };
  auth.signOut = async () => {
    auth.getCurrentUser = async () => null;
    auth.getCurrentSession = async () => null;
    // The auth service tells its listeners that the session ended.
    await app.switchTo(app.first);
  };
  const signOut = async () => {
    await bgModules.auth.signOut();
    globalLogic.clearWebsiteAuthentication();
  };
  const storedChatConfig = async (userId: string) => {
    const { rows } = await sql.query<{
      config: Partial<typeof SETTINGS_CONFIG.aiChat.config> | null;
    }>(
      "select settings -> $2 as config from public.user_profiles where id = $1",
      [userId, SETTINGS_CONFIG.aiChat.id],
    );
    return rows[0].config;
  };
  /** Does not wait for the load, so a test can act while the settings are still missing. */
  const showChat = (options?: ChatOptions) => {
    const logic = new AIChatLogic({
      services: app.uiServices,
      bgModules,
      globalLogic,
      createVoiceInputs: createEditorVoiceInputs,
      initialInputs: {
        events: globalLogic.events,
        uiCapabilities: createAppUICapabilities(),
        buildReferenceRuntime,
        displayContext,
        hasUser: !options?.signedOut,
        hasAuthSession: !options?.signedOut,
        onAgentSessionChange: options?.onAgentSessionChange,
      },
    });
    const opened = logic.initialize();
    onTestFinished(() => logic.cleanup());
    return { logic, opened };
  };
  const openChat = async (options?: ChatOptions) => {
    await modules.auth.initialize();
    await globalLogic.refreshGlobalState();
    if (options?.signedOut) await signOut();
    const { logic, opened } = showChat(options);
    await opened;
    return logic;
  };
  return {
    ...app,
    server,
    saveThread,
    signIn,
    signOut,
    storedChatConfig,
    showChat,
    openChat,
  };
}
