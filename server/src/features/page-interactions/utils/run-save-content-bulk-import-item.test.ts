import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  runSaveContentBulkImportItem,
  type SaveContentBulkImportItemRun,
} from "./run-save-content-bulk-import-item";

type Deps = Parameters<typeof runSaveContentBulkImportItem>[0];

function setUp(
  row: Record<string, unknown> = {},
  options: { busy?: boolean; save?: () => Promise<void> } = {},
) {
  const item: Record<string, unknown> = {
    id: "item-1",
    source: "save-content-bulk-import-item",
    parent_request_id: "import-1",
    user_id: "user-1",
    original_payload: { data: { url: "https://example.org/a" } },
    overall_status: "queued",
    fetch_status: "pending",
    fetch_attempts: 0,
    updated_at: "2026-12-23T10:00:00.000Z",
    ...row,
  };
  const saves: unknown[] = [];
  const deps = {
    storage: {
      contentProcessing: {
        loadRequest: async () => ({ ...item }),
        updateRequestIfUnchanged: async (input: {
          updatedAt: string;
          patch: object;
        }) => {
          if (input.updatedAt !== item.updated_at) return false;
          Object.assign(item, input.patch, { updated_at: "changed" });
          return true;
        },
      },
    },
    services: {
      workOwnership: {
        hold: (_key: string, work: Effect.Effect<unknown>) => work,
        runIfFree: (_key: string, work: Effect.Effect<unknown>) =>
          options.busy
            ? Effect.succeed({ acquired: false })
            : Effect.map(work, (result) => ({ acquired: true, result })),
      },
    },
  } as unknown as Deps;
  const run = (resume: boolean, claimUserId?: string) =>
    Effect.runPromise(
      runSaveContentBulkImportItem(deps, {
        itemRequestId: "item-1",
        resume,
        claimUserId,
        failStage: async ({ error }: { error: unknown }) => {
          Object.assign(item, {
            overall_status: "failed",
            last_error_message: (error as Error).message,
          });
        },
        saveContentEntityWithProcessingRequest: async (input: {
          processingRequestId: string;
        }) => {
          saves.push(input.processingRequestId);
          await options.save?.();
        },
      } as unknown as SaveContentBulkImportItemRun),
    );
  return { item, saves, run };
}

const notStarted = { started: false, failed: false };
const running = { overall_status: "running", fetch_status: "running" };

describe("one item of a bulk import", () => {
  it("is saved once, also when two calls name it at the same time", async () => {
    const { item, saves, run } = setUp();

    const results = await Promise.all([run(false), run(false)]);

    expect(results.filter((result) => result.started)).toEqual([
      { started: true, failed: false, parentRequestId: "import-1" },
    ]);
    expect(saves).toEqual(["item-1"]);
    expect(item.fetch_attempts).toBe(1);
  });

  it.each([
    { overall_status: "completed", fetch_status: "completed" },
    { overall_status: "failed", fetch_status: "failed" },
    // The save pipeline owns the stages after the fetch.
    { overall_status: "running", fetch_status: "completed" },
  ])("is not saved again after its fetch ended: %o", async (row) => {
    const { saves, run } = setUp(row);
    expect(await run(true)).toEqual(notStarted);
    expect(saves).toEqual([]);
  });

  it("goes on after a stop only when resumed and nobody works on it", async () => {
    expect(await setUp(running).run(false)).toEqual(notStarted);
    expect(await setUp(running, { busy: true }).run(true)).toEqual(notStarted);
    const stopped = setUp({ ...running, fetch_attempts: 1 });
    expect(await stopped.run(true)).toMatchObject({ started: true });
    expect(stopped.item.fetch_attempts).toBe(2);
  });

  it("ends as failed after three runs that did not finish", async () => {
    const { item, saves, run } = setUp({ ...running, fetch_attempts: 3 });

    expect(await run(true)).toMatchObject({ started: true, failed: true });

    expect(saves).toEqual([]);
    expect(item.last_error_message).toBe(
      "The import of this item stopped without finishing in 3 runs",
    );
  });

  it("records a failed save, and refuses the item of another user", async () => {
    const { item, run } = setUp(
      {},
      { save: () => Promise.reject(new Error("Page not found")) },
    );
    expect(await run(false, "user-2")).toEqual(notStarted);
    expect(await run(false, "user-1")).toEqual({
      started: true,
      failed: true,
      parentRequestId: "import-1",
    });
    expect(item.last_error_message).toBe("Page not found");
  });
});
