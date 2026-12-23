// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { ONBOARDING_YOUTUBE_VIDEO_URLS } from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import type { MemexEditorRef } from "@/features/editor/types";
import { ThreadPersistencePlugin } from "../logic/thread-persistence-plugin";
import {
  CAPTURED_MESSAGE_ID_A,
  DEMO_USER,
  PROVIDER_MODEL,
  STEVE_JOBS_PARTIAL_BULLET,
  makeExecutionEvent,
} from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";
import {
  STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
  steveJobsDConferenceLocalhostYoutubeEntity,
} from "./test-fixtures/steve-jobs-d-conference-localhost-copy";

async function setup(
  options?: Parameters<typeof setupChatStreamLifecycleTest>[0],
) {
  const test = await setupChatStreamLifecycleTest(options);
  onTestFinished(test.dispose);
  const errorContexts = () =>
    test.capturedErrors.map((event) =>
      event.type === "captureError" ? event.options?.context : event.type,
    );
  return { ...test, errorContexts };
}

/**
 * A call that waits until the test lets it fail. Before `arm`, the call
 * passes at once.
 */
function createHeldCall() {
  let held: PromiseWithResolvers<void> | null = null;
  const entered = Promise.withResolvers<void>();
  return {
    arm: () => {
      held = Promise.withResolvers<void>();
    },
    entered: entered.promise,
    fail: (error: Error) => held?.reject(error),
    call: async () => {
      if (!held) return;
      entered.resolve();
      await held.promise;
    },
  };
}

/** Lets the async work that follows a settled call run to its end. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("AIChatLogic when the chat closes", () => {
  it("inserts no reference when the chat closes while it waits for the editor", async () => {
    const { logic, globalLogic } = await setup();
    const editorId = logic.getEditorCacheId("1");
    const editorCalls: string[] = [];
    const editor = {
      isReady: () => true,
      isEmpty: () => true,
      addMention: async () => {
        editorCalls.push("addMention");
      },
      focusWithoutHostScroll: () => {
        editorCalls.push("focusWithoutHostScroll");
      },
    };

    const inserting = logic.insertReference({
      editorId,
      contentEntityId: steveJobsDConferenceLocalhostYoutubeEntity.id,
    });
    await flush();
    await logic.cleanup();
    // The Logic calls only these editor methods for a reference.
    globalLogic.registerEditor(editorId, editor as unknown as MemexEditorRef);
    await inserting;

    expect(editorCalls).toEqual([]);
    expect(globalLogic.state.activeEditorId).not.toBe(editorId);
  });

  it("reports a failed save of the refreshed models when the chat closed during it", async () => {
    const saving = createHeldCall();
    const { logic, errorContexts, waitForCapturedErrors } = await setup({
      refreshConnectionModels: async () => [
        { ...PROVIDER_MODEL, id: "gpt-6.1-terra-mini" },
      ],
      beforeSettingsUpdate: saving.call,
    });
    saving.arm();

    const refreshing =
      logic.modelSelection.refreshSelectedModelMetadata("codex");
    await saving.entered;
    await logic.cleanup();
    saving.fail(new Error("Settings are offline"));
    await refreshing;
    await waitForCapturedErrors(1);

    expect(errorContexts()).toEqual(["agent-chat-refresh-provider-models"]);
  });

  it("reports no failed new chat after a deletion when the chat closed during it", async () => {
    const hostError = new Error("The host closed the chat");
    let closesOnNewChat = false;
    const test = await setup({
      initialInputs: {
        onAgentSessionChange: (agentSessionId) => {
          if (!closesOnNewChat || agentSessionId !== undefined) return;
          void test.logic.cleanup();
          throw hostError;
        },
      },
    });
    const { logic, deletedThreadIds, errorContexts } = test;
    onTestFinished(logic.plugins.confirmation.mountDialog());
    await logic.loadThread(STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID);
    closesOnNewChat = true;

    const deleting = logic.deleteThread(
      STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
    );
    await vi.waitFor(() =>
      expect(logic.plugins.confirmation.state.request).not.toBeNull(),
    );
    logic.plugins.confirmation.confirm();
    await deleting.catch(() => undefined);
    await flush();

    expect(deletedThreadIds).toEqual([
      STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
    ]);
    expect(errorContexts()).toEqual([]);
  });

  it("finishes a deletion and logs its failure once when the chat closed during it", async () => {
    const request = Promise.withResolvers<never>();
    const callFunction = vi.fn(() => request.promise);
    // The real deletion of the background; only the server is replaced.
    const background = new ThreadPersistencePlugin({
      storage: {} as never,
      getCurrentUserId: async () => DEMO_USER.id,
      cloudFunctions: { callFunction },
      errorHandling: { captureError: () => {} },
    });
    await background.initialize();
    onTestFinished(() => background.cleanup());
    const { logic, logger } = await setup({
      deleteThread: (threadId) => background.deleteThread(threadId),
    });
    onTestFinished(logic.plugins.confirmation.mountDialog());
    await logic.loadThread(STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID);

    const deleting = logic.deleteThread(
      STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
    );
    await vi.waitFor(() =>
      expect(logic.plugins.confirmation.state.request).not.toBeNull(),
    );
    logic.plugins.confirmation.confirm();
    await vi.waitFor(() => expect(callFunction).toHaveBeenCalled());
    await logic.cleanup();
    request.reject(new Error("Delete is not allowed"));
    await deleting;

    expect(callFunction).toHaveBeenCalledExactlyOnceWith(
      "delete-content-entity",
      {
        kind: "chatThread",
        threadId: STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
      },
    );
    expect(
      logger.entries
        .filter(({ level }) => level === "error")
        .map(({ message }) => message),
    ).toEqual(["Failed to delete thread"]);
  });

  it("reports a failed cancellation when the chat closed during it", async () => {
    const cancelling = createHeldCall();
    const test = await setup({ cancelExecution: cancelling.call });
    const { logic, errorContexts, uiErrors } = test;
    void test.sendSteveJobsPrompt(1);
    const stream = await test.streams.next();
    stream.push(
      makeExecutionEvent(stream.executionId, 1, {
        type: "message_delta",
        messageId: CAPTURED_MESSAGE_ID_A,
        text: STEVE_JOBS_PARTIAL_BULLET,
      }),
    );
    await test.waitForPartialMarkdown();
    cancelling.arm();

    const stopping = logic.stopStream({ preservePartialResponse: true });
    await cancelling.entered;
    await logic.cleanup();
    cancelling.fail(new Error("Provider cancel endpoint returned 503"));
    await stopping;
    await test.waitForCapturedErrors(1);

    expect(errorContexts()).toEqual(["AI chat execution cancellation failed"]);
    expect(uiErrors).toEqual([]);
  });

  it("reports a failed preference save when the chat closed during it", async () => {
    const saving = createHeldCall();
    const test = await setup({ beforeSettingsUpdate: saving.call });
    saving.arm();

    const updating = test.logic.modelSelection.setSelectedSpeed("fast");
    await saving.entered;
    await test.logic.cleanup();
    saving.fail(new Error("Settings are offline"));
    await updating;
    await test.waitForCapturedErrors(1);

    expect(test.errorContexts()).toEqual([
      "agent-chat-model-speed-update-failed",
    ]);
  });

  it("reports a failed key save when the chat closed during it", async () => {
    const saving = createHeldCall();
    saving.arm();
    const test = await setup({
      saveOpenRouterApiKey: async () => {
        await saving.call();
        throw new Error("Not reached");
      },
    });

    test.logic.modelSelection.setOpenRouterKeyDraft("sk-or-test");
    const savingKey =
      test.logic.modelSelection.saveOpenRouterKeyAndLoadModels();
    await saving.entered;
    await test.logic.cleanup();
    saving.fail(new Error("The key is not valid"));
    await savingKey.catch(() => undefined);
    await test.waitForCapturedErrors(1);

    expect(test.errorContexts()).toEqual([
      "agent-chat-openrouter-key-save-failed",
    ]);
  });

  it("reports a failed onboarding progress write when the chat closed during it", async () => {
    const tracking = createHeldCall();
    tracking.arm();
    const trackedUrls: string[] = [];
    const test = await setup({
      deferPrepareReferences: true,
      trackSummarizeStart: async ({ url }) => {
        trackedUrls.push(url);
        await tracking.call();
      },
    });
    void test.sendSteveJobsPrompt(1);
    const preparation = await test.pendingPreparations.next();
    preparation.resolve({
      ...test.defaultPreparationOutput,
      contentEntities: [
        {
          ...steveJobsDConferenceLocalhostYoutubeEntity,
          url: ONBOARDING_YOUTUBE_VIDEO_URLS[0],
        },
      ],
    });
    const stream = await test.streams.next();
    stream.push(
      makeExecutionEvent(stream.executionId, 1, {
        type: "message_delta",
        messageId: CAPTURED_MESSAGE_ID_A,
        text: STEVE_JOBS_PARTIAL_BULLET,
      }),
    );

    await tracking.entered;
    await test.logic.cleanup();
    tracking.fail(new Error("Onboarding progress is offline"));
    await test.waitForCapturedErrors(1);

    expect(trackedUrls).toEqual([ONBOARDING_YOUTUBE_VIDEO_URLS[0]]);
    expect(test.errorContexts()).toEqual(["onboarding summary progress"]);
  });
});
