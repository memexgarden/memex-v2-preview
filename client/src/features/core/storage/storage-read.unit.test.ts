import { AgentChatPreferencesStorage } from "@/features/ai-chat/storage/agent-chat-preferences-storage";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { describe, expect, it } from "vitest";

describe("RPC read ownership", () => {
  it("does not start a cancelled lookup or accept an empty early return", async () => {
    let started = false;
    const storage = new AgentChatPreferencesStorage({
      storage: {
        get: async () => {
          started = true;
          return {};
        },
      },
    });
    const controller = new AbortController();
    const read = storage.readDebugAskAIFlag();
    controller.abort();
    await expect(runRpcRead(read, controller.signal)).rejects.toBe(
      controller.signal.reason,
    );
    expect(started).toBe(false);
  });

  it("checks the owner after the driver resolves", async () => {
    const pending = Promise.withResolvers<Record<string, unknown>>();
    const storage = new AgentChatPreferencesStorage({
      storage: { get: () => pending.promise },
    });
    const controller = new AbortController();
    const read = runRpcRead(storage.readDebugAskAIFlag(), controller.signal);
    pending.resolve({});
    queueMicrotask(() => controller.abort());
    await Promise.resolve();
    await expect(read).rejects.toBe(controller.signal.reason);
  });

  it("releases the caller when the browser cannot stop a read and later rejects", async () => {
    const pending = Promise.withResolvers<Record<string, unknown>>();
    const storage = new AgentChatPreferencesStorage({
      storage: { get: () => pending.promise },
    });
    const controller = new AbortController();
    const read = runRpcRead(storage.readDebugAskAIFlag(), controller.signal);
    controller.abort();
    await expect(read).rejects.toBe(controller.signal.reason);
    pending.reject(controller.signal.reason);
  });
});
