import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { SaveContentBatchLogic } from "./save-content-batch-logic";

type Deps = ConstructorParameters<typeof SaveContentBatchLogic>[0];
type Runtime = Parameters<SaveContentBatchLogic["saveContentEntityBatch"]>[1];

function setUp(trigger: () => Promise<void>, overrides: Partial<Runtime> = {}) {
  const triggers: unknown[] = [];
  const failedItems: unknown[] = [];
  const failedRequests: unknown[] = [];
  const captureException = vi.fn();
  const logic = new SaveContentBatchLogic({
    storage: {
      pageInteractions: {
        failQueuedBulkImportItems: (input: unknown) =>
          Effect.sync(() => {
            failedItems.push(input);
          }),
      },
    },
    services: {
      backendSentry: { captureException },
      saveContentBulkImportRunner: {
        trigger: async (input: unknown) => {
          triggers.push(input);
          await trigger();
        },
      },
    },
  } as unknown as Deps);
  let children = 0;
  const runtime = {
    userId: "user-1",
    createRequest: async () => ({ id: "import-1" }),
    createQueuedChild: async () => ({ id: `item-${(children += 1)}` }),
    patchResult: async () => undefined,
    failStage: async (input: { requestId: string }) => {
      failedRequests.push(input.requestId);
    },
    ...overrides,
  } as unknown as Runtime;
  const save = () =>
    runBoundaryEffect(
      logic.saveContentEntityBatch(
        {
          items: Array.from({ length: 6 }, (_, index) => ({
            data: { url: `https://example.org/${index}` },
          })),
        },
        runtime,
        () => Promise.reject(new Error("An import does not save inline")),
      ),
    );
  return { save, triggers, failedItems, failedRequests, captureException };
}

describe("a bulk import", () => {
  it("names its parent request to the workers", async () => {
    const { save, triggers, failedItems } = setUp(async () => undefined);

    const output = await save();

    expect(output.bulkImport?.parentProcessingRequestId).toBe("import-1");
    expect(triggers).toEqual([{ parentRequestId: "import-1" }]);
    expect(failedItems).toEqual([]);
  });

  it("shows as failed when the workers cannot be reached", async () => {
    const setup = setUp(() => Promise.reject(new Error("Workers are away")));

    const output = await setup.save();

    // The client reads the failure of each item from its request.
    expect(output.bulkImport?.processingRequestIds).toHaveLength(6);
    expect(setup.failedItems).toEqual([
      {
        parentRequestId: "import-1",
        source: "save-content-bulk-import-item",
        message: "Workers are away",
      },
    ]);
    expect(setup.failedRequests).toEqual(["import-1"]);
    expect(setup.captureException).toHaveBeenCalledTimes(1);
  });

  const childFailure = new Error("The item is lost");
  const patchFailure = new Error("The count is lost");
  let created = 0;
  it.each([
    [
      "an item cannot be queued",
      childFailure,
      {
        createQueuedChild: async () => {
          created += 1;
          if (created === 3) throw childFailure;
          return { id: `item-${created}` };
        },
      },
    ],
    [
      "its items cannot be counted",
      patchFailure,
      { patchResult: () => Promise.reject(patchFailure) },
    ],
  ])("ends as failed when %s", async (_name, failure, overrides) => {
    const setup = setUp(
      async () => undefined,
      overrides as unknown as Partial<Runtime>,
    );

    await expect(setup.save()).rejects.toBe(failure);

    expect(setup.failedItems).toMatchObject([
      { parentRequestId: "import-1", message: failure.message },
    ]);
    expect(setup.failedRequests).toEqual(["import-1"]);
    expect(setup.triggers).toEqual([]);
  });

  it("reports a failure that it cannot record and keeps the first error", async () => {
    const recordFailure = new Error("Database away");
    const setup = setUp(async () => undefined, {
      createQueuedChild: () => Promise.reject(childFailure),
      failStage: () => Promise.reject(recordFailure),
    });

    await expect(setup.save()).rejects.toBe(childFailure);
    expect(setup.captureException.mock.calls).toEqual([
      [
        recordFailure,
        {
          context: "save-content-bulk-import:record-failure",
          extras: { parentRequestId: "import-1" },
        },
      ],
    ]);
  });
});
