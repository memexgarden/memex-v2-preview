import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { attempt } from "../../core/utils/attempt";
import { createDirectWork } from "../../core/utils/direct-work";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { IndexContentResult } from "../indexing/shared/types";
import { ChatThreadIndexingLogic } from "./chat-thread-indexing-logic";

const THREAD = "3f1c2a5e-6d0b-4c1a-9a51-0d5a7a1f0c11";
const OTHER = "8b0f4e57-2c3d-4f6a-8d62-1e6b8b2f1d22";
const DONE: IndexContentResult = { success: true, embeddingUpdated: true };

function setUp(
  options: {
    versions?: Record<string, string>;
    index?: (threadId: string, run: number) => Promise<IndexContentResult>;
    held?: string[];
  } = {},
) {
  const versions = new Map(
    Object.entries(options.versions ?? { [THREAD]: "1" }),
  );
  const runs: string[] = [];
  const indexed: string[] = [];
  const failed: string[] = [];
  const reported: unknown[] = [];
  const since: string[] = [];
  const logic = new ChatThreadIndexingLogic({
    storage: {
      chatThreadIndexing: {
        getThreadChangedAt: (id) => Effect.succeed(versions.get(id) ?? null),
        listThreadIdsChangedSince: (changedSince) => {
          since.push(changedSince);
          return Effect.succeed([...versions.keys()]);
        },
      },
    },
    services: {
      logger: { error: () => undefined } as never,
      backendSentry: {
        captureException: (error: unknown) => reported.push(error),
      } as never,
      workOwnership: {
        hold: (_key: string, work: Effect.Effect<unknown, unknown>) => work,
        runIfFree: (key: string, work: Effect.Effect<unknown, unknown>) =>
          options.held?.some((id) => key.endsWith(id))
            ? Effect.succeed({ acquired: false })
            : work.pipe(Effect.map((result) => ({ acquired: true, result }))),
      } as never,
    },
    indexThread: (id) =>
      attempt(async () => {
        runs.push(id);
        return (await options.index?.(id, runs.length)) ?? DONE;
      }),
    onIndexed: async (id) => void indexed.push(id),
    onFailed: async (_id, message) => void failed.push(message),
    retryDelayMs: 1,
  });
  return { logic, versions, runs, indexed, failed, reported, since };
}

describe("ChatThreadIndexingLogic", () => {
  it("indexes a chat once when nothing changes during the run", async () => {
    const test = setUp();
    await runBoundaryEffect(test.logic.index(THREAD));
    expect(test.runs).toEqual([THREAD]);
    expect(test.indexed).toEqual([THREAD]);
  });

  it("indexes again when the chat changed during the run", async () => {
    const test = setUp({
      index: async (id, run) => {
        if (run === 1) test.versions.set(id, "2");
        return DONE;
      },
    });
    await runBoundaryEffect(test.logic.index(THREAD));
    expect(test.runs).toHaveLength(2);
    expect(test.indexed).toEqual([THREAD]);
  });

  it("does nothing for a deleted chat", async () => {
    const test = setUp({ versions: {} });
    await runBoundaryEffect(test.logic.index(THREAD));
    expect(test.runs).toEqual([]);
    expect(test.indexed).toEqual([]);
  });

  it("tries again after an embedding failure", async () => {
    const test = setUp({
      index: async (_id, run) =>
        run === 1
          ? {
              success: true,
              embeddingIssue: {
                status: "partial",
                stage: "embedding_generation",
                message: "Rate limited",
                needsBackfill: true,
              },
            }
          : DONE,
    });
    await runBoundaryEffect(test.logic.index(THREAD));
    expect(test.runs).toHaveLength(2);
    expect(test.reported).toEqual([]);
  });

  it("reports one failure after the last try", async () => {
    const test = setUp({
      index: async () => {
        throw new Error("Vector store is away");
      },
    });
    await expect(runBoundaryEffect(test.logic.index(THREAD))).rejects.toThrow(
      "Vector store is away",
    );
    expect(test.runs).toHaveLength(3);
    expect(test.reported).toHaveLength(1);
    expect(test.failed).toEqual(["Vector store is away"]);
    expect(test.indexed).toEqual([]);
  });

  it("does not report an interruption as a failure", async () => {
    const started = Promise.withResolvers<void>();
    const test = setUp({
      index: () => {
        started.resolve();
        return new Promise(() => undefined);
      },
    });
    const controller = new AbortController();
    const run = runBoundaryEffect(test.logic.index(THREAD), {
      signal: controller.signal,
    });
    await started.promise;
    controller.abort();
    await expect(run).rejects.toBeDefined();
    expect(test.failed).toEqual([]);
    expect(test.reported).toEqual([]);
  });

  it("joins saves of one chat that arrive during a run", async () => {
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const test = setUp({
      index: async (_id, run) => {
        if (run === 1) {
          started.resolve();
          await gate.promise;
        }
        return DONE;
      },
    });
    const work = createDirectWork<string, void>({
      runnerName: "test",
      concurrency: 4,
      keyOf: (id) => id,
      run: (id) => test.logic.index(id),
    });
    const first = work.submit(THREAD);
    await started.promise;
    const later = [work.submit(THREAD), work.submit(THREAD)];
    gate.resolve();
    await Promise.all([first, ...later]);
    expect(test.runs).toHaveLength(2);
  });

  it("resumes the chats of the last day that no other process indexes", async () => {
    const test = setUp({
      versions: { [THREAD]: "1", [OTHER]: "1" },
      held: [OTHER],
    });
    const before = Date.now();
    const result = await runBoundaryEffect(
      test.logic.resumeInterrupted((id) => test.logic.index(id)),
    );
    expect(result).toEqual({ resumed: 1, failed: 0 });
    expect(test.runs).toEqual([THREAD]);
    const windowMs = before - Date.parse(test.since[0]);
    expect(Math.round(windowMs / 3_600_000)).toBe(24);
  });

  it("ends the running chats and starts no other when it is stopped", async () => {
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const chats = ["a", "b", "c", "d"];
    const test = setUp({
      versions: Object.fromEntries(chats.map((id) => [id, "1"])),
      index: async (_id, run) => {
        if (run === 2) started.resolve();
        await gate.promise;
        return DONE;
      },
    });
    const controller = new AbortController();
    const resume = runBoundaryEffect(
      test.logic.resumeInterrupted((id) => test.logic.index(id)),
      { signal: controller.signal },
    );
    const stopped = expect(resume).rejects.toThrow("Request cancelled");
    await started.promise;
    controller.abort();
    gate.resolve();
    await stopped;
    expect(test.runs).toEqual(["a", "b"]);
    expect(test.indexed.toSorted()).toEqual(["a", "b"]);
  });

  it("continues the resume after a chat that fails", async () => {
    const test = setUp({
      versions: { [THREAD]: "1", [OTHER]: "1" },
      index: async (id) => {
        if (id === THREAD) throw new Error("Broken chat");
        return DONE;
      },
    });
    const result = await runBoundaryEffect(
      test.logic.resumeInterrupted((id) => test.logic.index(id)),
    );
    expect(result).toEqual({ resumed: 1, failed: 1 });
    expect(test.indexed).toEqual([OTHER]);
  });
});
