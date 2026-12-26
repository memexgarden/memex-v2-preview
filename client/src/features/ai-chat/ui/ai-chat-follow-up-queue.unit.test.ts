// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { JSONContent } from "@tiptap/core";
import type { MemexEditorRef } from "@/features/editor/types";
import { openErrorBox } from "@/features/in-page-ui/ui/error-box/test-error-box";
import {
  CAPTURED_MESSAGE_ID_A,
  DEMO_USER,
  STEVE_JOBS_PARTIAL_BULLET,
  makeCompletedExecutionEvent,
  makeExecutionEvent,
} from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";

const doc = (text: string): JSONContent => ({
  type: "doc",
  content: text
    ? [{ type: "paragraph", content: [{ type: "text", text }] }]
    : [],
});

const textOf = (content: JSONContent | undefined): string =>
  (content?.content ?? [])
    .flatMap((node) => node.content ?? [])
    .map((node) => node.text ?? "")
    .join("");

function createFakeEditor(initial: JSONContent) {
  let content = initial;
  const focusCalls: boolean[] = [];
  const editor = {
    getEditorJSONState: () => content,
    setContent: (next: JSONContent) => {
      content = next;
    },
    focusEndWithoutHostScroll: (value: boolean) => {
      focusCalls.push(value);
    },
  };
  return {
    // The Logic calls only these editor methods for the follow-up draft.
    ref: editor as unknown as MemexEditorRef,
    type: (text: string) => {
      content = doc(text);
    },
    text: () =>
      (content.content ?? [])
        .flatMap((node) => node.content ?? [])
        .map((node) => node.text ?? "")
        .join(""),
    focusCalls,
  };
}

async function setupStreaming(options?: {
  steerExecution?: (executionId: string, prompt: string) => Promise<void>;
}) {
  const test = await setupChatStreamLifecycleTest(options);
  onTestFinished(test.dispose);
  const { logic, globalLogic } = test;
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
  const draft = logic.state.messages.at(-1);
  if (!draft) throw new Error("Expected a follow-up draft");
  const editor = createFakeEditor(doc(""));
  globalLogic.registerEditor(
    logic.getEditorCacheId(draft.id.toString()),
    editor.ref,
  );
  const queue = () =>
    logic.state.queuedFollowUpMessages.map((message) => message.preview);
  // The alternate send always queues the draft, as Mod+Enter does.
  const enqueue = (): string | null => {
    const queuedBefore = logic.state.queuedFollowUpMessages.length;
    logic.followUpQueue.sendFollowUpWhileRunning(draft.id, true);
    return logic.state.queuedFollowUpMessages.length > queuedBefore
      ? (logic.state.queuedFollowUpMessages.at(-1)?.id ?? null)
      : null;
  };
  return { ...test, stream, draftId: draft.id, editor, queue, enqueue };
}

describe("AIChatLogic follow-up queue", () => {
  it("queues the draft while a reply streams and clears the composer", async () => {
    const { logic, editor, queue, enqueue } = await setupStreaming();

    editor.type("  First   follow-up ");
    const queuedId = enqueue();

    expect(queuedId).toEqual(expect.any(String));
    expect(queue()).toEqual(["First follow-up"]);
    expect(logic.state.queuedFollowUpMessages[0].prompt).toBe(
      "First   follow-up",
    );
    expect(editor.text()).toBe("");
    expect(enqueue()).toBeNull();
  });

  it("does not queue when no reply streams", async () => {
    const test = await setupChatStreamLifecycleTest();
    onTestFinished(test.dispose);
    const draft = test.logic.state.messages.at(-1);
    if (!draft) throw new Error("Expected a draft");

    test.logic.followUpQueue.sendFollowUpWhileRunning(draft.id, true);
    expect(test.logic.state.queuedFollowUpMessages).toEqual([]);
  });

  it("reorders, drops and removes queued messages", async () => {
    const { logic, editor, queue, enqueue } = await setupStreaming();
    const ids: string[] = [];
    for (const text of ["one", "two", "three"]) {
      editor.type(text);
      ids.push(enqueue() ?? "");
    }

    logic.followUpQueue.dropQueuedFollowUp(
      { preventDefault: () => {}, dataTransfer: { getData: () => ids[2] } },
      ids[0],
    );
    expect(queue()).toEqual(["three", "one", "two"]);

    const preventDefault = vi.fn();
    logic.followUpQueue.dropQueuedFollowUp(
      { preventDefault, dataTransfer: { getData: () => ids[1] } },
      ids[2],
    );
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(queue()).toEqual(["two", "three", "one"]);

    logic.followUpQueue.toggleShowAllQueuedFollowUps();
    expect(logic.state.showAllQueuedFollowUps).toBe(true);
    logic.followUpQueue.removeQueuedFollowUpMessage(ids[0]);
    expect(queue()).toEqual(["two", "three"]);
    logic.followUpQueue.removeQueuedFollowUpMessage(ids[2]);
    logic.followUpQueue.removeQueuedFollowUpMessage(ids[1]);
    expect(queue()).toEqual([]);
    expect(logic.state.showAllQueuedFollowUps).toBe(false);
  });

  it("edits a queued message in the composer and puts the draft back", async () => {
    const { logic, editor, queue, enqueue } = await setupStreaming();
    editor.type("queued text");
    const queuedId = enqueue() ?? "";
    editor.type("thread draft");

    logic.followUpQueue.beginQueuedFollowUpEdit(queuedId);
    expect(logic.state.editingQueuedFollowUpId).toBe(queuedId);
    expect(editor.text()).toBe("queued text");

    editor.type("changed text");
    // The composer confirm of the draft saves the queued message edit.
    const draft = logic.state.messages.at(-1);
    if (!draft) throw new Error("Expected the follow-up draft");
    logic.composer.confirmMessage(draft, {
      index: logic.state.messages.length - 1,
      isLastMessage: true,
      debugAskAIEnabled: false,
    });
    expect(queue()).toEqual(["changed text"]);
    expect(logic.state.editingQueuedFollowUpId).toBeNull();
    expect(editor.text()).toBe("thread draft");

    expect(logic.followUpQueue.editLatestQueuedFollowUp()).toBe(true);
    expect(logic.state.showAllQueuedFollowUps).toBe(true);
    expect(editor.text()).toBe("changed text");
    expect(logic.followUpQueue.editLatestQueuedFollowUp()).toBe(false);
    editor.type("not saved");
    logic.followUpQueue.cancelQueuedFollowUpEdit();
    expect(queue()).toEqual(["changed text"]);
    expect(editor.text()).toBe("thread draft");
    expect(editor.focusCalls.length).toBeGreaterThan(0);
  });

  it("steers a queued message into the running reply", async () => {
    const steered: Array<{ executionId: string; prompt: string }> = [];
    const { logic, enqueue, editor, queue, stream } = await setupStreaming({
      steerExecution: async (executionId, prompt) => {
        steered.push({ executionId, prompt });
      },
    });
    editor.type("steer this");
    enqueue();

    await logic.followUpQueue.steerNextQueuedFollowUpMessage();

    expect(steered).toEqual([
      { executionId: stream.executionId, prompt: "steer this" },
    ]);
    expect(queue()).toEqual([]);
    expect(logic.state.steeringQueuedFollowUpId).toBeNull();
  });

  it("keeps the message queued, and shows and reports a failed steer", async () => {
    const { logic, globalLogic, draftId, editor, queue, capturedErrors } =
      await setupStreaming({
        steerExecution: async () => {
          throw new Error("Steering is closed");
        },
      });
    editor.type("steer this");
    const shown = await openErrorBox(globalLogic.events);

    logic.followUpQueue.sendFollowUpWhileRunning(draftId, false);
    await vi.waitFor(() => expect(shown()).toHaveLength(1));

    expect(queue()).toEqual(["steer this"]);
    expect(shown()).toEqual([
      "Could not add the message to the running reply. It will be sent after this reply.",
    ]);
    expect(
      capturedErrors.map((event) =>
        event.type === "captureError" ? event.options?.context : event.type,
      ),
    ).toMatchInlineSnapshot(`
      [
        "AI chat follow-up steering failed",
      ]
    `);
  });

  it("queues with the alternate send", async () => {
    const { logic, draftId, editor, queue } = await setupStreaming({
      steerExecution: async () => {
        throw new Error("Not expected");
      },
    });
    editor.type("queue this");

    logic.followUpQueue.sendFollowUpWhileRunning(draftId, true);

    expect(queue()).toEqual(["queue this"]);
  });

  it("says that a changed edit is lost when the reply ends and the draft stays", async () => {
    const test = await setupStreaming();
    const { logic, globalLogic, enqueue, editor, stream } = test;
    editor.type("queued text");
    const queuedId = enqueue() ?? "";
    editor.type("thread draft");
    logic.followUpQueue.beginQueuedFollowUpEdit(queuedId);
    editor.type("changed text");
    const shown = await openErrorBox(globalLogic.events);

    stream.push(
      makeCompletedExecutionEvent(
        stream.executionId,
        2,
        STEVE_JOBS_PARTIAL_BULLET,
      ),
    );
    stream.complete();

    await vi.waitFor(() =>
      expect(shown()).toEqual([
        "The queued message is being sent. Your changes to it were lost. Type them again as a new message.",
      ]),
    );
    expect(editor.text()).toBe("thread draft");
  });

  it("takes the next queued message out of the queue to send it when the reply ends", async () => {
    const test = await setupStreaming();
    const { logic, enqueue, editor, queue, stream, startRequests, streams } =
      test;
    // The queued send passes the client action gate only with a plan.
    test.globalLogic.acceptAuthenticatedUser({
      ...DEMO_USER,
      entitlements: { createdAt: 0, updatedAt: 0, status: "active" },
    });
    editor.type("next question");
    enqueue();

    stream.push(
      makeCompletedExecutionEvent(
        stream.executionId,
        2,
        STEVE_JOBS_PARTIAL_BULLET,
      ),
    );
    stream.complete();

    const nextStream = await streams.next();
    expect(startRequests).toHaveLength(2);
    expect(queue()).toEqual([]);
    expect(nextStream.executionId).not.toBe(stream.executionId);
    expect(
      logic.state.messages.map((message) => ({
        id: message.id,
        role: message.llmMessage?.role ?? "draft",
        text: textOf(message.content),
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "id": 1,
          "role": "user",
          "text": "summarize the first 3min: ",
        },
        {
          "id": 2,
          "role": "assistant",
          "text": "",
        },
        {
          "id": 3,
          "role": "user",
          "text": "next question",
        },
        {
          "id": 4,
          "role": "draft",
          "text": "",
        },
        {
          "id": 5,
          "role": "draft",
          "text": "",
        },
      ]
    `);
  });
});
