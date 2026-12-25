// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from "vitest";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import {
  STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
  steveJobsDConferenceLocalhostYoutubeEntity,
} from "./test-fixtures/steve-jobs-d-conference-localhost-copy";
import { createRecordingThreadPersistence } from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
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

  it("starts a sent message and keeps saveThread durable when the view closes during the preparation", async () => {
    const ctx = await setupPreparationTest();
    const sendPromise = ctx.sendSteveJobsPrompt(1);
    const pendingPreparation = await ctx.pendingPreparations.next();
    expect(pendingPreparation.rpcOptions?.signal).toBeUndefined();

    const persistence = createRecordingThreadPersistence();
    const savePromise = persistence.plugin.saveThread(
      persistence.threadToSave,
      false,
    );
    await persistence.persistStateEntered.promise;

    await ctx.logic.cleanup();
    expect(pendingPreparation.rpcContextSignal?.aborted).toBe(false);

    pendingPreparation.resolve(ctx.defaultPreparationOutput);
    await expect(sendPromise).resolves.toBeUndefined();
    expect(ctx.startRequests).toHaveLength(1);
    expect(ctx.streams.items).toHaveLength(0);
    expect(ctx.cancelledExecutionIds).toEqual([]);

    persistence.persistStateGate.resolve();
    const saved = await savePromise;
    expect(saved).toEqual({
      id: STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
    });
    expect(saved.selectorContentId).toBeUndefined();
    expect(persistence.operations).toEqual([
      "save-chat-thread",
      "clearThreadRelationships",
      "upsertRelationships",
    ]);
    expect(persistence.relationships).toEqual(
      [
        steveJobsDConferenceLocalhostYoutubeEntity.id,
        "c800081d-1aad-5503-aad2-4b5f82bcd7a9",
        "8aef5012-ce21-5ce7-855b-d361345b5657",
        "40b0655a-e112-57fd-9b13-cbd4b7032cdd",
        "f9b12e4c-298f-5fb6-983f-a97a8a6807ed",
        "eaae1137-c2a7-53c4-af41-b412772c7a92",
        "8df6def7-cce4-5de6-8401-9b1554a66b7a",
        "461d95aa-8ac0-52a6-8cd3-e30fa3ac1d42",
        "58c755e9-3910-5676-97e2-95c31be1ecbc",
      ].map((targetId) => ({
        source_id: STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
        target_id: targetId,
        relationship_type: "reference",
      })),
    );
    expect(ctx.capturedErrors).toEqual([]);
  });
});
