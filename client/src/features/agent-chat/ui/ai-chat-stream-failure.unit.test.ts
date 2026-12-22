// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { JSONContent } from "@tiptap/core";
import type { AiExecutionErrorCode } from "@app/common/features/ai-runtime";
import { AUTHENTICATION_REQUIRED_ERROR_CODE } from "../utils/ai-chat-model-source";
import {
  CAPTURED_MESSAGE_ID_A,
  PROVIDER_CONNECTION,
  STEVE_JOBS_PARTIAL_BULLET,
  makeExecutionEvent,
} from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";
import {
  STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
  steveJobsDConferenceLocalhostUserMessage,
} from "./test-fixtures/steve-jobs-d-conference-localhost-copy";

const doc = (text: string): JSONContent => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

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
    let connectionLists = 0;
    const test = await setup({
      onRefreshSettings: () => {
        settingsRefreshes += 1;
      },
      listConnections: async () => {
        connectionLists += 1;
        return [PROVIDER_CONNECTION];
      },
    });
    const listsAtStart = connectionLists;

    await failReply(test, { code: AUTHENTICATION_REQUIRED_ERROR_CODE });

    await vi.waitFor(() => expect(connectionLists).toBe(listsAtStart + 1));
    expect(settingsRefreshes).toBe(1);
  });

  it("restarts the saved conversation at an edited user message", async () => {
    const test = await setup();
    const { logic, startRequests } = test;
    await logic.loadThread(STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID);
    const userMessage = logic.state.messages.find(
      (message) => message.llmMessage?.role === "user",
    );
    if (!userMessage) throw new Error("Expected a saved user message");

    void logic.sendMessage(Number(userMessage.id), {
      queuedContent: doc("What did he say about the iPhone?"),
      bypassAuthGate: true,
      bypassClientActionGate: true,
    });
    await vi.waitFor(() => expect(startRequests).toHaveLength(1));

    expect({
      persistedMessageId: userMessage.persistedMessageId,
      conversationRestart: startRequests[0]?.conversationRestart,
    }).toMatchInlineSnapshot(`
      {
        "conversationRestart": {
          "expectedRevision": 1,
          "messageId": "4f30fc7a-77fb-4b17-8628-cf60310df458:user:1",
        },
        "persistedMessageId": "4f30fc7a-77fb-4b17-8628-cf60310df458:user:1",
      }
    `);
  });
});
