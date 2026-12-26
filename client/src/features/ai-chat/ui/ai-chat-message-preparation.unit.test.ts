// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from "vitest";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";

async function setupPreparationTest() {
  const ctx = await setupChatStreamLifecycleTest({
    deferPrepareReferences: true,
  });
  onTestFinished(ctx.dispose);
  return ctx;
}

describe("a sent message during its preparation", () => {
  it("does not start a message that the user stops during the preparation", async () => {
    const ctx = await setupPreparationTest();
    const sendPromise = ctx.sendSteveJobsPrompt(1);
    const preparation = await ctx.pendingPreparations.next();

    // The stop does not wait for the preparation, which can take minutes.
    await ctx.logic.stopStream({ preservePartialResponse: true });
    expect(ctx.logic.state.hasStopFailed).toBe(false);
    await ctx.logic.cleanup();
    preparation.resolve(ctx.defaultPreparationOutput);
    await expect(sendPromise).resolves.toBeUndefined();

    expect(ctx.startRequests).toEqual([]);
    expect(ctx.cancelledExecutionIds).toEqual([]);
    expect(ctx.startFailures).toEqual([]);
    expect(ctx.capturedErrors).toEqual([]);
  });

  it("does not send the message of the earlier account after an account change", async () => {
    const ctx = await setupPreparationTest();
    const sendPromise = ctx.sendSteveJobsPrompt(1);
    const preparation = await ctx.pendingPreparations.next();

    await ctx.logic.cleanup();
    ctx.account.id = crypto.randomUUID();
    preparation.resolve(ctx.defaultPreparationOutput);
    await expect(sendPromise).resolves.toBeUndefined();

    expect(ctx.startRequests).toEqual([]);
    expect(ctx.startFailures).toEqual([new AccountChangedError()]);
  });
});
