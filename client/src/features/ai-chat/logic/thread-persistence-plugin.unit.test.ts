import { describe, expect, it, vi } from "vitest";
import { createRecordingThreadPersistence } from "../ui/test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { ThreadPersistencePlugin } from "./thread-persistence-plugin";

describe("ThreadPersistencePlugin after cleanup", () => {
  it("finishes a chat save that started before the cleanup", async () => {
    const test = createRecordingThreadPersistence();
    await test.plugin.initialize();

    // Only a thread with one reference also saves its summary selector.
    const saving = test.plugin.saveThread(
      {
        ...test.threadToSave,
        messages: test.threadToSave.messages.slice(0, 1),
      },
      true,
    );
    await test.persistStateEntered.promise;
    await test.plugin.cleanup();
    test.persistStateGate.resolve();
    const saved = await saving;

    expect(saved.id).toBe(test.threadToSave.id);
    expect(test.operations).toEqual([
      "save-chat-thread",
      "upsertSummarySelector",
      "upsertUserContentEntityLink",
    ]);
    expect(saved.selectorContentId).toBeTruthy();
    expect(test.replacements).toEqual([
      {
        p_thread_id: saved.id,
        p_reference_ids: test.threadToSave.referenceContentIds,
        p_selector_id: saved.selectorContentId,
      },
    ]);
  });

  it("replaces an empty set without a separate delete", async () => {
    const test = createRecordingThreadPersistence();
    test.persistStateGate.resolve();
    await test.plugin.saveThread(
      {
        ...test.threadToSave,
        messages: [],
        referenceContentIds: [],
      },
      true,
    );
    expect(test.operations).toEqual(["save-chat-thread"]);
    expect(test.replacements).toEqual([
      {
        p_thread_id: test.threadToSave.id,
        p_reference_ids: [],
      },
    ]);
  });

  it("reports a refused replacement without clearing previous links", async () => {
    const test = createRecordingThreadPersistence(true);
    test.persistStateGate.resolve();
    await expect(
      test.plugin.saveThread(test.threadToSave, true),
    ).rejects.toMatchObject({
      code: "42501",
    });
    expect(test.operations).toEqual(["save-chat-thread"]);
    expect(test.replacements).toHaveLength(1);
  });

  it("sends a chat deletion and reports its failure after the cleanup", async () => {
    const userId = Promise.withResolvers<string>();
    const failure = new Error("Deletion refused");
    const callFunction = vi.fn(async () => {
      throw failure;
    });
    const captureError = vi.fn();
    const plugin = new ThreadPersistencePlugin({
      storage: {} as never,
      getCurrentUserId: () => userId.promise,
      cloudFunctions: { callFunction: callFunction as never },
      errorHandling: { captureError },
    });
    await plugin.initialize();

    const deleting = plugin.deleteThread("thread-1");
    await plugin.cleanup();
    userId.resolve("user-1");

    await expect(deleting).rejects.toBe(failure);
    expect(callFunction).toHaveBeenCalledWith("delete-content-entity", {
      kind: "chatThread",
      threadId: "thread-1",
    });
    expect(captureError).toHaveBeenCalledWith(failure, {
      context: "agent-chat:delete-thread",
      errorClass: "red",
    });
  });
});
