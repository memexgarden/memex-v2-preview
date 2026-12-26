import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { SaveFunctionUnavailableError } from "../services/types";
import { SaveContentBulkImportWorkerLogic } from "./save-content-bulk-import-worker-logic";

function setUp(params: {
  imports: Record<string, string[]>;
  concurrency?: number;
  busyKeys?: string[];
  save?: (
    itemId: string,
    resume: boolean,
  ) => Promise<{ started: boolean; failed: boolean }>;
}) {
  const calls: Array<[itemId: string, resume: boolean]> = [];
  const failures: Array<[itemId: string, message: string]> = [];
  const refreshed: string[] = [];
  const functionDeps = {
    services: {
      backendSentry: { captureException: vi.fn() },
      workOwnership: {
        runIfFree: (key: string, work: Effect.Effect<unknown>) =>
          params.busyKeys?.includes(key)
            ? Effect.succeed({ acquired: false })
            : Effect.map(work, (result) => ({ acquired: true, result })),
      },
    },
    pageInteractionsRuntimeWorkflow: {
      refreshSaveContentBulkImportParent: (input: {
        parentRequestId: string;
      }) => Effect.sync(() => refreshed.push(input.parentRequestId)),
      contentProcessing: {
        loadContentProcessingRequest: async () => ({ fetch_status: "pending" }),
        failCurrentContentProcessingStage: async (input: {
          requestId: string;
          error: Error;
        }) => failures.push([input.requestId, input.error.message]),
      },
    },
  } as unknown as FunctionHandlerDeps;
  const logic = new SaveContentBulkImportWorkerLogic({
    concurrency: params.concurrency ?? 2,
    functionDeps,
    storage: {
      listUnfinishedImports: () => Effect.succeed(Object.keys(params.imports)),
      listUnfinishedItems: (parentRequestId) =>
        Effect.succeed(params.imports[parentRequestId] ?? []),
      listOldItems: () => Effect.succeed([]),
      listOldImports: () => Effect.succeed([]),
    },
    service: {
      saveItem: ({ itemRequestId, resume }) =>
        Effect.tryPromise({
          try: async () => {
            calls.push([itemRequestId, resume]);
            return params.save
              ? params.save(itemRequestId, resume)
              : { started: true, failed: false };
          },
          catch: (error) => error as Error,
        }),
    },
  });
  return { logic, calls, failures, refreshed };
}

const direct = { parentRequestId: "large", recovery: false };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("bulk import worker", () => {
  it("gives a small import its share while a large one runs", async () => {
    const { logic, calls } = setUp({
      imports: {
        large: Array.from({ length: 20 }, (_, index) => `large-${index}`),
        small: ["small-0", "small-1"],
      },
      save: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { started: true, failed: false };
      },
    });

    const large = Effect.runPromise(logic.processImport(direct));
    await vi.advanceTimersByTimeAsync(15);
    const small = Effect.runPromise(
      logic.processImport({ parentRequestId: "small", recovery: false }),
    );
    await vi.runAllTimersAsync();

    expect(await small).toEqual({ completed: 2, failed: 0, skipped: 0 });
    expect(await large).toEqual({ completed: 20, failed: 0, skipped: 0 });
    const order = calls.map(([itemId]) => itemId);
    expect(order.indexOf("small-1")).toBeLessThan(order.indexOf("large-8"));
  });

  it("tries again after a restart of the save service, without a second save", async () => {
    let answers = 0;
    const { logic, calls, failures } = setUp({
      imports: { large: ["item"] },
      save: async () => {
        answers += 1;
        if (answers === 1) throw new SaveFunctionUnavailableError("restart");
        return { started: true, failed: false };
      },
    });

    const result = Effect.runPromise(logic.processImport(direct));
    await vi.runAllTimersAsync();

    expect(await result).toEqual({ completed: 1, failed: 0, skipped: 0 });
    // The first call may still run, so the second one must not repeat it.
    expect(calls).toEqual([
      ["item", false],
      ["item", true],
    ]);
    expect(failures).toEqual([]);
  });

  it("fails only the items that the save service cannot take", async () => {
    const { logic, failures, refreshed } = setUp({
      imports: { large: ["refused", "unreachable", "good"] },
      save: async (itemId) => {
        if (itemId === "refused") throw new Error("status 403");
        if (itemId === "unreachable")
          throw new SaveFunctionUnavailableError("not reachable");
        return { started: true, failed: false };
      },
    });

    const result = Effect.runPromise(logic.processImport(direct));
    await vi.runAllTimersAsync();

    expect(await result).toEqual({ completed: 1, failed: 2, skipped: 0 });
    expect(failures).toEqual([
      ["refused", "status 403"],
      ["unreachable", "not reachable"],
    ]);
    expect(refreshed).toEqual(["large", "large"]);
  });

  it("leaves an item alone that the save service still works on", async () => {
    const { logic, failures } = setUp({
      imports: { large: ["item"] },
      busyKeys: ["content-processing:item"],
      save: () => Promise.reject(new SaveFunctionUnavailableError("timeout")),
    });

    const result = Effect.runPromise(logic.processImport(direct));
    await vi.runAllTimersAsync();

    expect(await result).toEqual({ completed: 0, failed: 0, skipped: 1 });
    expect(failures).toEqual([]);
  });

  it("does not fail an item when the worker stops", async () => {
    const { logic, calls, failures } = setUp({
      imports: { large: ["item"] },
      save: () => new Promise(() => undefined),
    });
    const controller = new AbortController();
    const run = Effect.runPromiseExit(
      logic.processImport({ ...direct, recovery: true }),
      { signal: controller.signal },
    );
    await vi.advanceTimersByTimeAsync(1);
    controller.abort();
    await run;

    expect(calls).toEqual([["item", true]]);
    expect(failures).toEqual([]);
  });
});
