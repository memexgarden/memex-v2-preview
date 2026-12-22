import { expect, test } from "vitest";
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
