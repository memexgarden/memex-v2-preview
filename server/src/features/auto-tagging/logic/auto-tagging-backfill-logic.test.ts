import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { AutoTaggingBackfillLogic } from "./auto-tagging-backfill-logic";

type Row = Record<string, unknown>;

function item(id: string, extra: Row = {}): Row {
  return {
    id,
    user_id: "user-1",
    content_entity_id: `content-${id}`,
    content_type: "web",
    original_payload: { rule_id: "rule-1", batch_id: "batch" },
    overall_status: "queued",
    auto_tagging_status: "pending",
    auto_tagging_attempts: 0,
    updated_at: "2026-12-23T10:00:00.000Z",
    ...extra,
  };
}

function setUp(
  rows: Row[],
  options: {
    busyKeys?: string[];
    tag?: (requestId: string) => Promise<{ errorMessage?: string }>;
  } = {},
) {
  const byId = new Map(rows.map((row) => [row.id as string, row]));
  const tagged: unknown[] = [];
  const captureException = vi.fn();
  const released = vi.fn();
  const warn = vi.fn();
  const functionDeps = {
    storage: {
      autoTagging: {
        listUnfinishedBackfillRequestIds: () =>
          Effect.sync(() => [...byId.keys()]),
      },
      contentProcessing: {
        loadRequest: async (id: string) => ({ ...byId.get(id) }),
        updateRequestIfUnchanged: async (input: {
          requestId: string;
          updatedAt: string;
          patch: object;
        }) => {
          const row = byId.get(input.requestId)!;
          if (row.updated_at !== input.updatedAt) return false;
          Object.assign(row, input.patch, { updated_at: "changed" });
          return true;
        },
      },
    },
    services: {
      logger: { warn },
      backendSentry: { captureException },
      workOwnership: {
        hold: (_key: string, work: Effect.Effect<unknown>) =>
          work.pipe(Effect.ensuring(Effect.sync(released))),
        runIfFree: (key: string, work: Effect.Effect<unknown>) =>
          options.busyKeys?.includes(key)
            ? Effect.succeed({ acquired: false })
            : Effect.map(work, (result) => ({ acquired: true, result })),
      },
    },
    contentProcessingWorkflow: {
      markContentProcessingStageFailed: async (input: {
        requestId: string;
        error: Error;
      }) =>
        Object.assign(byId.get(input.requestId)!, {
          overall_status: "failed",
          last_error_message: input.error.message,
        }),
    },
  } as unknown as FunctionHandlerDeps;
  const logic = new AutoTaggingBackfillLogic({
    functionDeps,
    concurrency: 2,
    runAutoTagging: ({ processingRequestId, ruleIds }) =>
      Effect.tryPromise({
        try: async () => {
          tagged.push([processingRequestId, ruleIds]);
          return {
            appliedTagIds: [],
            ...(await options.tag?.(processingRequestId!)),
          };
        },
        catch: (error) => error,
      }),
  });
  const run = (recovery: boolean, signal?: AbortSignal) =>
    Effect.runPromise(logic.processBackfill({ batchId: "batch", recovery }), {
      signal,
    });
  return { run, byId, tagged, captureException, released, warn };
}

const running = { overall_status: "running", auto_tagging_status: "running" };

describe("auto-tagging backfill", () => {
  it("holds ownership until a slow write finishes even after the stop limit", async () => {
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const { run, released, warn } = setUp([item("slow")], {
      tag: async () => {
        started.resolve();
        await finish.promise;
        return {};
      },
    });
    const stop = new AbortController();
    const result = run(false, stop.signal);
    await started.promise;
    vi.useFakeTimers();
    try {
      const stopped = expect(result).rejects.toBeDefined();
      stop.abort();
      await vi.advanceTimersByTimeAsync(8_000);
      await stopped;
      expect(warn).toHaveBeenCalledOnce();
      expect(released).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      finish.resolve();
    }
    await vi.waitFor(() => expect(released).toHaveBeenCalledOnce());
  });

  it("tags each queued item once when two calls overlap", async () => {
    const { run, byId, tagged } = setUp([item("a"), item("b")]);

    const results = await Promise.all([run(false), run(false)]);

    expect(results.reduce((sum, result) => sum + result.completed, 0)).toBe(2);
    expect(tagged.toSorted()).toEqual([
      ["a", ["rule-1"]],
      ["b", ["rule-1"]],
    ]);
    expect(byId.get("a")).toMatchObject({ auto_tagging_attempts: 1 });
  });

  it("resumes only the items that nobody finished or still does", async () => {
    const { run, tagged } = setUp(
      [
        item("done", { overall_status: "completed" }),
        item("live", running),
        item("stopped", { ...running, auto_tagging_attempts: 1 }),
      ],
      { busyKeys: ["content-processing:live"] },
    );

    expect(await run(true)).toEqual({ completed: 1, failed: 0, skipped: 2 });
    expect(tagged).toEqual([["stopped", ["rule-1"]]]);
  });

  it("ends an item as failed after three runs that did not finish", async () => {
    const { run, byId, tagged } = setUp([
      item("a", { ...running, auto_tagging_attempts: 3 }),
    ]);

    expect(await run(true)).toEqual({ completed: 0, failed: 1, skipped: 0 });
    expect(tagged).toEqual([]);
    expect(byId.get("a")).toMatchObject({
      overall_status: "failed",
      last_error_message: "Auto-tagging stopped without finishing in 3 runs",
    });
  });

  it("goes on with the other items after a failure, and reports one it cannot record", async () => {
    const { run, captureException } = setUp([item("a"), item("b"), item("c")], {
      tag: async (requestId) => {
        if (requestId === "a") return { errorMessage: "No answer" };
        if (requestId === "b") throw new Error("Database is away");
        return {};
      },
    });

    expect(await run(false)).toEqual({ completed: 1, failed: 2, skipped: 0 });
    expect(captureException).toHaveBeenCalledTimes(1);
  });
});
