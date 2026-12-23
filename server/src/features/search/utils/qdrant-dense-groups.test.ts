import { describe, expect, test } from "vitest";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import type {
  QdrantSearchGroup,
  QdrantSearchHit,
  QdrantSearchQuery,
} from "../types";
import {
  queryDenseGroups,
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

describe("queryDenseGroups", () => {
  test("bounds dense batch concurrency to 4 and preserves document order", async () => {
    // 6 batches of 128 documents = 768 discovered documents.
    const docIds = Array.from({ length: 768 }, (_, index) => `doc-${index}`);
    let active = 0;
    let maxActive = 0;
    let batchCount = 0;

    const qdrant = {
      queryGroupsBatch: async (): Promise<QdrantSearchGroup[][]> => [
        docIds.map((id) => ({ id, hits: [makeHit(id)] })),
      ],
      queryBatch: async (
        queries: QdrantSearchQuery[],
      ): Promise<QdrantSearchHit[][]> => {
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
              condition && "match" in condition && "value" in condition.match
                ? String(condition.match.value)
                : "unknown";
            return [makeHit(docId)];
          });
        } finally {
          active -= 1;
        }
      },
    };

    const [groups] = await queryDenseGroups(qdrant, [makeQuery(768)]);

    expect(batchCount).toBe(6);
    expect(maxActive).toBe(4);
    expect(groups.map((group) => group.id)).toEqual(docIds);
  });

  test("aborts peer dense batches and skips remaining batches on failure", async () => {
    // 6 batches of 128 documents.
    const docIds = Array.from({ length: 768 }, (_, index) => `doc-${index}`);
    const startedBatches: number[] = [];
    const abortedBatches: number[] = [];
    let batchIndex = 0;
    const failure = new Error("qdrant-batch-1-failed");

    const qdrant = {
      queryGroupsBatch: async (): Promise<QdrantSearchGroup[][]> => [
        docIds.map((id) => ({ id, hits: [makeHit(id)] })),
      ],
      queryBatch: async (
        _queries: QdrantSearchQuery[],
        options?: { signal?: AbortSignal },
      ): Promise<QdrantSearchHit[][]> => {
        const current = batchIndex;
        batchIndex += 1;
        startedBatches.push(current);
        if (current === 1) {
          await new Promise((resolve) => setTimeout(resolve, 10));
          throw failure;
        }
        return new Promise<QdrantSearchHit[][]>((_resolve, reject) => {
          options?.signal?.addEventListener(
            "abort",
            () => {
              abortedBatches.push(current);
              reject(options.signal?.reason);
            },
            { once: true },
          );
        });
      },
    };

    await expect(queryDenseGroups(qdrant, [makeQuery(768)])).rejects.toBe(
      failure,
    );
    expect(startedBatches).toEqual([0, 1, 2, 3]);
    expect(abortedBatches.toSorted((a, b) => a - b)).toEqual([0, 2, 3]);
  });

  test("rejects an already-aborted signal without calling Qdrant", async () => {
    const controller = new AbortController();
    controller.abort();
    let called = false;

    const qdrant = {
      queryGroupsBatch: async (): Promise<QdrantSearchGroup[][]> => {
        called = true;
        return [];
      },
      queryBatch: async (): Promise<QdrantSearchHit[][]> => {
        called = true;
        return [];
      },
    };

    await expect(
      queryDenseGroups(qdrant, [makeQuery(10)], controller.signal),
    ).rejects.toBeInstanceOf(RequestCancelledError);
    expect(called).toBe(false);
  });
});
