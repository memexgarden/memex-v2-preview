// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  AI_CHAT_AUTO_MODEL_ID,
  type OpenRouterModelSummary,
} from "@app/common/features/ai-chat/types";
import type { AiRuntimeTaskSelection } from "@app/common/features/ai-runtime/services/types";
import type {
  AiRuntimeConnection,
  AiRuntimeModel,
} from "@app/common/features/ai-runtime/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SharedLibraryEntryLinkListItem } from "@app/common/features/sharing/types";
import {
  buildPersistedSteveJobsThread,
  DEMO_USER,
  PROVIDER_CONNECTION,
  PROVIDER_CONNECTION_ID,
  PROVIDER_MODEL,
  PROVIDER_MODEL_ID,
} from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";
import { STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID } from "./test-fixtures/steve-jobs-d-conference-localhost-copy";

const THREAD_ID = STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID;
const OTHER_USER = { ...DEMO_USER, id: "7f762a88-88b2-443a-8e35-ec70faf3d39c" };
const OTHER_MODEL: AiRuntimeModel = {
  ...PROVIDER_MODEL,
  id: "gpt-6.1-terra-mini",
  name: "gpt-6.1-terra-mini",
  isDefault: false,
};

/** Answers at once until `hold`. After it, each call waits for `held`. */
function createHeldRead<T>(answer: T) {
  const held = Promise.withResolvers<T>();
  const asked = Promise.withResolvers<void>();
  let isHeld = false;
  return {
    hold: () => {
      isHeld = true;
    },
    asked: asked.promise,
    held,
    read: async () => {
      if (!isHeld) return answer;
      asked.resolve();
      return held.promise;
    },
  };
}

async function setup(
  options?: Parameters<typeof setupChatStreamLifecycleTest>[0],
) {
  const test = await setupChatStreamLifecycleTest(options);
  onTestFinished(test.dispose);
  return test;
}

const aborted = (signals: (AbortSignal | undefined)[]) =>
  signals.map((signal) => signal?.aborted);

describe("AIChatLogic reads when the thread changes", () => {
  it("cancels the thread read when another thread opens", async () => {
    const thread = createHeldRead<ContentEntity[] | null>([
      buildPersistedSteveJobsThread(),
    ]);
    const { logic, signalsOf } = await setup({ getThread: thread.read });
    thread.hold();
    void logic.loadThread(OTHER_USER.id);
    await thread.asked;
    const loading = logic.loadThread(THREAD_ID);
    thread.held.resolve([buildPersistedSteveJobsThread()]);
    await loading;

    expect(aborted(signalsOf("aiChat.getThread"))).toEqual([true, false]);
    expect(logic.state.threadId).toBe(THREAD_ID);
  });

  it("keeps the new chat when the thread read before it ends late", async () => {
    const thread = createHeldRead<ContentEntity[] | null>(null);
    const { logic } = await setup({ getThread: thread.read });
    thread.hold();
    const loading = logic.loadThread(THREAD_ID);
    await thread.asked;
    await logic.createNewThread();
    thread.held.resolve(null);
    await loading;

    expect(logic.state.threadId).toBeUndefined();
    expect(logic.state.threadLoadState).toBe("pristine");
  });

  it("cancels the link read when the thread changes or the menu closes", async () => {
    const links = createHeldRead<SharedLibraryEntryLinkListItem[]>([]);
    const { logic, signalsOf } = await setup({
      sharedLinks: { list: links.read },
    });
    await logic.loadThread(THREAD_ID);
    links.hold();
    logic.openShareDropdown();
    await logic.createNewThread();
    expect(logic.state.sharedThreadLinksLoadState).toBe("success");
    logic.openShareDropdown();
    logic.closeShareDropdown();

    expect(aborted(signalsOf("search.listSharedLibraryEntryLinks"))).toEqual([
      true,
      true,
    ]);
    expect(logic.state.sharedThreadLinksLoadState).toBe("success");
  });

  it("discovers no models when the thread changes during the account read", async () => {
    const accounts = createHeldRead<AiRuntimeConnection[]>([
      PROVIDER_CONNECTION,
    ]);
    const refreshConnectionModels = vi.fn(async () => [PROVIDER_MODEL]);
    const { logic } = await setup({
      listConnections: accounts.read,
      refreshConnectionModels,
    });
    accounts.hold();
    const refreshing =
      logic.modelSelection.refreshSelectedModelMetadata("codex");
    await accounts.asked;
    await logic.createNewThread();
    accounts.held.resolve([PROVIDER_CONNECTION]);
    await refreshing;

    expect(refreshConnectionModels).not.toHaveBeenCalled();
    expect(logic.state.providerRuntimeModelsLoadState).toBe("success");
  });

  it("gives the new chat no provider account from a send in the chat before it", async () => {
    const selection = createHeldRead<AiRuntimeTaskSelection>({
      connection: PROVIDER_CONNECTION,
      modelId: PROVIDER_MODEL_ID,
    });
    const { logic, globalLogic, startRequests, sendSteveJobsPrompt } =
      await setup({ resolveTaskSelection: selection.read });
    // The event chooses an account without a model. Its draft is empty, so
    // it sends nothing.
    await globalLogic.events.emit({
      type: "sendAgentChatMessage",
      providerRuntimeConnectionId: PROVIDER_CONNECTION_ID,
    });
    selection.hold();
    const sending = sendSteveJobsPrompt();
    await selection.asked;
    const opening = logic.createNewThread();
    selection.held.resolve({
      connection: PROVIDER_CONNECTION,
      modelId: PROVIDER_MODEL_ID,
    });
    await Promise.all([opening, sending]);

    expect(logic.state.threadRuntime).toBeUndefined();
    expect(startRequests).toEqual([]);
  });
});

describe("AIChatLogic reads when the model changes", () => {
  it("keeps the chosen model when the default model arrives late", async () => {
    const answer = {
      connection: PROVIDER_CONNECTION,
      modelId: PROVIDER_MODEL_ID,
    };
    const selection = createHeldRead<AiRuntimeTaskSelection>(answer);
    const { logic } = await setup({
      resolveTaskSelection: selection.read,
      refreshConnectionModels: async () => [PROVIDER_MODEL, OTHER_MODEL],
    });
    await logic.modelSelection.refreshSelectedModelMetadata("codex");
    // Without a chosen model, the chat asks the server for the default.
    await logic.modelSelection.selectModel(AI_CHAT_AUTO_MODEL_ID);
    await logic.createNewThread();
    selection.hold();
    const loading = logic.modelSelection.refreshProviderRuntimeConnection();
    await selection.asked;
    await logic.modelSelection.selectModel(
      `provider-runtime:codex:${OTHER_MODEL.id}`,
    );
    selection.held.resolve(answer);
    await loading;

    expect(logic.state.modelPreferenceError).toBeNull();
    expect(logic.state.providerRuntimeModelId).toBe(OTHER_MODEL.id);
  });
});

describe("AIChatLogic reads when the account changes", () => {
  it("reads the thread again for the next account", async () => {
    const thread = createHeldRead<ContentEntity[] | null>(null);
    const { logic, globalLogic, signalsOf } = await setup({
      getThread: thread.read,
    });
    thread.hold();
    void logic.loadThread(THREAD_ID);
    await thread.asked;
    globalLogic.acceptAuthenticatedUser(OTHER_USER);
    thread.held.resolve([buildPersistedSteveJobsThread()]);
    await vi.waitFor(() => expect(logic.state.threadLoadState).toBe("success"));

    expect(aborted(signalsOf("aiChat.getThread"))).toEqual([true, false]);
  });

  it("shows no catalog of the account that signed out", async () => {
    const catalog = createHeldRead<OpenRouterModelSummary[]>([]);
    const { logic, globalLogic, signalsOf } = await setup({
      fetchOpenRouterModels: catalog.read,
    });
    catalog.hold();
    await logic.modelSelection.refreshSelectedModelMetadata("openrouter");
    await catalog.asked;
    globalLogic.setCurrentUser(null);

    expect(signalsOf("settings.fetchOpenRouterModels").at(-1)?.aborted).toBe(
      true,
    );
    expect(logic.state.availableModelsLoadState).toBe("pristine");
  });

  it("saves no models of the account that signed out", async () => {
    const models = createHeldRead([PROVIDER_MODEL]);
    const { logic, globalLogic, settingsSaves } = await setup({
      refreshConnectionModels: models.read,
    });
    const savesAtStart = settingsSaves.length;
    models.hold();
    const refreshing =
      logic.modelSelection.refreshSelectedModelMetadata("codex");
    await models.asked;
    globalLogic.setCurrentUser(null);
    models.held.resolve([PROVIDER_MODEL, OTHER_MODEL]);
    await refreshing;

    expect(settingsSaves).toHaveLength(savesAtStart);
  });

  it("continues a thread read when the first sign-in ends during it", async () => {
    const thread = createHeldRead<ContentEntity[] | null>(null);
    const { logic, globalLogic, getThreadCalls } = await setup({
      getThread: thread.read,
    });
    globalLogic.setCurrentUser(null);
    thread.hold();
    const loading = logic.loadThread(THREAD_ID);
    await thread.asked;
    globalLogic.acceptAuthenticatedUser(DEMO_USER);
    thread.held.resolve([buildPersistedSteveJobsThread()]);
    await loading;

    expect(getThreadCalls).toEqual([THREAD_ID]);
    expect(logic.state.threadLoadState).toBe("success");
  });
});
