import { describe, expect, it, vi } from "vitest";
import { ThreadPersistencePlugin } from "./thread-persistence-plugin";

describe("ThreadPersistencePlugin after cleanup", () => {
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
