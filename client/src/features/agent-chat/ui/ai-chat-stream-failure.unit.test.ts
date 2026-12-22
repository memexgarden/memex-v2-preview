// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from "vitest";
import type { AiExecutionErrorCode } from "@app/common/features/ai-runtime";
import { AUTHENTICATION_REQUIRED_ERROR_CODE } from "../utils/ai-chat-model-source";
import {
  CAPTURED_MESSAGE_ID_A,
  PROVIDER_CONNECTION,
  STEVE_JOBS_PARTIAL_BULLET,
  makeExecutionEvent,
} from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";
import { steveJobsDConferenceLocalhostUserMessage } from "./test-fixtures/steve-jobs-d-conference-localhost-copy";

async function setup(
  options?: Parameters<typeof setupChatStreamLifecycleTest>[0],
) {
  const test = await setupChatStreamLifecycleTest(options);
  onTestFinished(test.dispose);
  return test;
}

/** Sends the prompt and fails its reply with this provider error. */
async function failReply(
  test: Awaited<ReturnType<typeof setup>>,
  error: { code: AiExecutionErrorCode },
) {
  const sending = test.sendSteveJobsPrompt(1);
  const stream = await test.streams.next();
  stream.push(
    makeExecutionEvent(stream.executionId, 1, {
      type: "message_delta",
      messageId: CAPTURED_MESSAGE_ID_A,
      text: STEVE_JOBS_PARTIAL_BULLET,
    }),
  );
  stream.push(
    makeExecutionEvent(stream.executionId, 2, {
      type: "error",
      error: {
        code: error.code,
        message: "The provider refused the request",
        retryable: false,
      },
    }),
  );
  stream.complete();
  await sending;
}

describe("AIChatLogic stream failures", () => {
  it("puts the failed prompt back in the draft", async () => {
    const test = await setup();

    await failReply(test, { code: "provider_unavailable" });

    expect(test.logic.state.loadState).toBe("error");
    const draft = test.logic.state.messages.at(-1);
    expect(draft?.llmMessage).toBeUndefined();
    expect(draft?.content).toEqual(
      steveJobsDConferenceLocalhostUserMessage.content,
    );
  });

  it("refreshes the provider connections after an authentication failure", async () => {
    let settingsRefreshes = 0;
    let listsAfterFailure: PromiseWithResolvers<void> | null = null;
    const test = await setup({
      onRefreshSettings: () => {
        settingsRefreshes += 1;
      },
      listConnections: async () => {
        listsAfterFailure?.resolve();
        return [PROVIDER_CONNECTION];
      },
    });
    listsAfterFailure = Promise.withResolvers<void>();

    await failReply(test, { code: AUTHENTICATION_REQUIRED_ERROR_CODE });

    await listsAfterFailure.promise;
    expect(settingsRefreshes).toBe(1);
  });
});
