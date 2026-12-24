import { expect, test } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { QdrantNamedEntitiesSyncLogic } from "./qdrant-named-entities-sync-logic";

type SyncLogicProps = ConstructorParameters<
  typeof QdrantNamedEntitiesSyncLogic
>[0];

test("reports a failed collection setup, and a later start tries it again", async () => {
  const unavailable = new Error("connect ECONNREFUSED 127.0.0.1:6333");
  const outcomes: (Error | null)[] = [unavailable, null];
  const reports: unknown[] = [];
  const logic = new QdrantNamedEntitiesSyncLogic({
    storage: {} as SyncLogicProps["storage"],
    qdrant: {
      ensureCollection: async () => {
        const outcome = outcomes.shift();
        if (outcome) throw outcome;
      },
    } as SyncLogicProps["qdrant"],
    captureBackendSentryException: (error, options) => {
      reports.push([error, options.context]);
    },
  });

  await expect(logic.initialize()).rejects.toBe(unavailable);
  expect(reports).toEqual([
    [unavailable, "named-entities.qdrant-alias-sync.initialize"],
  ]);

  await logic.initialize();
  expect(outcomes).toEqual([]);
  expect(reports).toHaveLength(1);
});

test("a stop finishes the running batch and starts no other", async () => {
  const queue = ["a", "b", "c", "d"].map((aliasId) => ({ aliasId }));
  const isWriting = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const deleted: string[] = [];
  const logic = new QdrantNamedEntitiesSyncLogic({
    storage: {
      listQueueBatch: async (limit: number) => queue.slice(0, limit),
      getAliasesByIds: async () => [],
      ackQueueBatch: async (batch: unknown[]) => {
        queue.splice(0, batch.length);
      },
    } as unknown as SyncLogicProps["storage"],
    qdrant: {
      deleteByAliasIds: async (ids: string[]) => {
        isWriting.resolve();
        await answer.promise;
        deleted.push(...ids);
      },
    } as SyncLogicProps["qdrant"],
  });
  const controller = new AbortController();

  const drain = runBoundaryEffect(logic.drainQueueEffect({ batchSize: 2 }), {
    signal: controller.signal,
  });
  const stopped = expect(drain).rejects.toThrow("Request cancelled");
  await isWriting.promise;
  controller.abort();
  answer.resolve();
  await stopped;

  expect(deleted).toEqual(["a", "b"]);
  expect(queue).toEqual([{ aliasId: "c" }, { aliasId: "d" }]);
});
