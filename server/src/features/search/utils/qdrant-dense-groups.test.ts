import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import { attempt } from "../../core/utils/attempt";
import type {
  QdrantChunkScore,
  QdrantGroupedSearchQuery,
  QdrantSearchGroup,
  QdrantSearchHit,
  QdrantSearchQuery,
} from "../types";
import {
  queryDenseGroupsEffect,
  type QdrantDenseGroupedSearchQuery,
} from "./qdrant-dense-groups";

function makeQuery(limit: number): QdrantDenseGroupedSearchQuery {
  return {
    kind: "dense",
    vector: [1, 0, 0],
    filter: {},
    limit,
    groupBy: "content_id",
    groupSize: 2,
  };
}

function makeHit(docId: string): QdrantSearchHit {
  return {
    id: `chunk-${docId}`,
    score: 0.9,
    payload: {
      content_id: docId,
      revision: 1,
      chunk_type: "text",
    },
  };
}

function makeChunkScore(docId: string): QdrantChunkScore {
  return {
    id: `chunk-${docId}`,
    score: 0.9,
  };
}

describe("queryDenseGroupsEffect", () => {
  test("bounds dense batch concurrency to 4, disables rescoring, and preserves document order", async () => {
    // 6 batches of 128 documents = 768 discovered documents.
    const docIds = Array.from({ length: 768 }, (_, index) => `doc-${index}`);
    let active = 0;
    let maxActive = 0;
    let batchCount = 0;
    const seenGroupQueries: QdrantGroupedSearchQuery[] = [];
    const seenBatchQueries: QdrantSearchQuery[] = [];

    const qdrant = {
      queryGroupsBatch: (queries: QdrantGroupedSearchQuery[]) =>
        Effect.sync((): QdrantSearchGroup[][] => {
          seenGroupQueries.push(...queries);
          return [docIds.map((id) => ({ id, hits: [makeHit(id)] }))];
        }),
      queryChunkScoresBatch: (queries: QdrantSearchQuery[]) =>
        Effect.tryPromise({
          try: async () => {
            seenBatchQueries.push(...queries);
            const currentBatch = batchCount;
            batchCount += 1;
            active += 1;
            maxActive = Math.max(maxActive, active);
            try {
              // Earlier batches sleep longer so responses finish out of order.
              await new Promise((resolve) =>
                setTimeout(resolve, Math.max(1, (6 - currentBatch) * 4)),
              );
              return queries.map((query) => {
                const condition = query.filter.must?.[0];
                const docId =
                  condition &&
                  "match" in condition &&
                  "value" in condition.match
                    ? String(condition.match.value)
                    : "unknown";
                return [makeChunkScore(docId)];
              });
            } finally {
              active -= 1;
            }
          },
          catch: (error) => error,
        }),
    };

    const [groups] = await Effect.runPromise(
      queryDenseGroupsEffect(qdrant, [makeQuery(768)]),
    );

    expect(batchCount).toBe(6);
    expect(maxActive).toBe(4);
    expect(groups.map((group) => group.id)).toEqual(docIds);
    expect(seenGroupQueries[0]).toMatchObject({
      groupSize: 1,
      hnswEf: 1024,
      quantizationRescore: false,
    });
    expect(
      seenBatchQueries.every((query) => query.quantizationRescore === false),
    ).toBe(true);
  });

  test("aborts peer dense batches and skips remaining batches on failure", async () => {
    // 6 batches of 128 documents.
    const docIds = Array.from({ length: 768 }, (_, index) => `doc-${index}`);
    const startedBatches: number[] = [];
    const abortedBatches: number[] = [];
    let batchIndex = 0;
    const failure = new Error("qdrant-batch-1-failed");

    const qdrant = {
      queryGroupsBatch: () =>
        Effect.succeed<QdrantSearchGroup[][]>([
          docIds.map((id) => ({ id, hits: [makeHit(id)] })),
        ]),
      queryChunkScoresBatch: (_queries: QdrantSearchQuery[]) =>
        Effect.tryPromise({
          try: async (signal) => {
            const current = batchIndex;
            batchIndex += 1;
            startedBatches.push(current);
            if (current === 1) {
              await new Promise((resolve) => setTimeout(resolve, 10));
              throw failure;
            }
            return new Promise<QdrantChunkScore[][]>((_resolve, reject) => {
              signal.addEventListener(
                "abort",
                () => {
                  abortedBatches.push(current);
                  reject(signal.reason);
                },
                { once: true },
              );
            });
          },
          catch: (error) => error,
        }),
    };

    await expect(
      Effect.runPromise(queryDenseGroupsEffect(qdrant, [makeQuery(768)])),
    ).rejects.toBe(failure);
    expect(startedBatches).toEqual([0, 1, 2, 3]);
    expect(abortedBatches.toSorted((a, b) => a - b)).toEqual([0, 2, 3]);
  });
});
