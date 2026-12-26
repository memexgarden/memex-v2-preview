import { Effect } from "effect";
import { afterEach, describe, expect, test, vi } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { QdrantPoint, QdrantSearchQuery } from "../types";
import { QdrantSearchStorage } from "./qdrant-search-storage";
import { testQdrantHttp } from "../utils/test-qdrant-http";

const createTestQdrantHttp = testQdrantHttp(
  (config) => new QdrantSearchStorage(config),
);

const uuid = (index: number) =>
  `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const vector = (first = 1) => [first, ...Array<number>(1535).fill(0)];
const COLLECTION = "/collections/memex_test";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Qdrant points", () => {
  const point = (overrides: Partial<QdrantPoint> = {}): QdrantPoint => ({
    id: uuid(1),
    dense: vector(),
    text: "Fixing a sourdough starter",
    payload: {
      content_id: uuid(2),
      revision: 4,
      chunk_type: "text",
      user_ids: [uuid(9), uuid(8), uuid(9)],
    },
    ...overrides,
  });

  test("writes only the allowed payload with sorted unique users", async () => {
    const { storage, requests } = createTestQdrantHttp();
    const source = point();
    await runBoundaryEffect(
      storage.upsertPoints([
        {
          ...source,
          payload: { ...source.payload, title: "secret" } as never,
        },
        {
          id: uuid(3),
          text: "No vector",
          payload: { content_id: uuid(2), revision: 0 },
        },
      ]),
    );
    expect(requests).toEqual([
      {
        method: "PUT",
        path: `${COLLECTION}/points?wait=true&ordering=strong`,
        body: {
          update_mode: "upsert",
          points: [
            {
              id: uuid(1),
              vector: {
                dense: vector(),
                lexical: {
                  text: "Fixing a sourdough starter",
                  model: "qdrant/bm25",
                },
              },
              payload: {
                content_id: uuid(2),
                revision: 4,
                chunk_type: "text",
                user_ids: [uuid(8), uuid(9)],
              },
            },
            {
              id: uuid(3),
              vector: { lexical: { text: "No vector", model: "qdrant/bm25" } },
              payload: { content_id: uuid(2), revision: 0 },
            },
          ],
        },
      },
    ]);
  });

  test.each([
    ["Qdrant point and content IDs must be UUIDs", { id: "page" }],
    [
      "Qdrant point revision must be a nonnegative safe integer",
      { payload: { content_id: uuid(2), revision: -1 } },
    ],
    [
      "Qdrant user_ids must contain only UUID strings",
      { payload: { content_id: uuid(2), revision: 1, user_ids: [7 as never] } },
    ],
    ["Qdrant dense vectors must contain 1536", { dense: vector(0) }],
    ["Qdrant lexical input must not be empty", { text: "  " }],
  ])("refuses an invalid point: %s", async (message, overrides) => {
    const { storage, requests } = createTestQdrantHttp();
    await expect(
      runBoundaryEffect(storage.upsertPoints([point(overrides)])),
    ).rejects.toThrow(message);
    expect(requests).toEqual([]);
  });

  test("syncs points in one insert, one payload write and one vector write", async () => {
    const { storage, requests } = createTestQdrantHttp();
    await runBoundaryEffect(
      storage.syncPoints([point(), point({ id: uuid(3), dense: null })]),
    );
    expect(requests.map(({ path }) => path.split("?")[0])).toEqual([
      `${COLLECTION}/points`,
      `${COLLECTION}/points/payload`,
      `${COLLECTION}/points/vectors`,
    ]);
    expect(requests[0].body).toMatchObject({ update_mode: "insert_only" });
    expect(requests[1].body).toEqual({
      filter: {
        must: [
          { has_id: [uuid(1), uuid(3)] },
          { key: "revision", range: { lte: 4 } },
        ],
      },
      payload: {
        content_id: uuid(2),
        revision: 4,
        chunk_type: "text",
        user_ids: [uuid(8), uuid(9)],
      },
    });
    expect(requests[2].body).toMatchObject({
      update_filter: { must: [{ key: "revision", match: { value: 4 } }] },
      points: [
        { id: uuid(1), vector: { dense: vector() } },
        { id: uuid(3), vector: { lexical: { model: "qdrant/bm25" } } },
      ],
    });
  });

  test("updates vectors and payload, and deletes points", async () => {
    const { storage, requests } = createTestQdrantHttp();
    await runBoundaryEffect(
      storage.updateDenseVectors([{ id: uuid(1), dense: vector(2) }]),
    );
    await runBoundaryEffect(storage.deleteDenseVector(uuid(1)));
    await runBoundaryEffect(storage.deleteContentPoints(uuid(2), [uuid(1)], 4));
    await runBoundaryEffect(storage.deletePoints([uuid(1)]));
    await runBoundaryEffect(
      storage.setPayloadByContentId(
        uuid(2),
        { user_ids: [uuid(9), uuid(8)], revision: 5 },
        { maxRevision: 5 },
      ),
    );
    const suffix = "?wait=true&ordering=strong";
    expect(requests).toEqual([
      {
        method: "PUT",
        path: `${COLLECTION}/points/vectors${suffix}`,
        body: { points: [{ id: uuid(1), vector: { dense: vector(2) } }] },
      },
      {
        method: "POST",
        path: `${COLLECTION}/points/vectors/delete${suffix}`,
        body: {
          filter: { must: [{ has_id: [uuid(1)] }] },
          vector: ["dense"],
        },
      },
      {
        method: "POST",
        path: `${COLLECTION}/points/delete${suffix}`,
        body: {
          filter: {
            must: [
              { key: "content_id", match: { value: uuid(2) } },
              { key: "revision", range: { lte: 4 } },
            ],
            must_not: [{ has_id: [uuid(1)] }],
          },
        },
      },
      {
        method: "POST",
        path: `${COLLECTION}/points/delete${suffix}`,
        body: { points: [uuid(1)] },
      },
      {
        method: "POST",
        path: `${COLLECTION}/points/payload${suffix}`,
        body: {
          filter: {
            must: [
              { key: "content_id", match: { value: uuid(2) } },
              { key: "revision", range: { lte: 5 } },
            ],
          },
          payload: { user_ids: [uuid(8), uuid(9)], revision: 5 },
        },
      },
    ]);
  });

  test("keeps a refused vector update an error when every point exists", async () => {
    const { storage, requests } = createTestQdrantHttp(({ method }) =>
      method === "PUT"
        ? new Response(null, { status: 404 })
        : [{ id: uuid(1) }],
    );
    await expect(
      runBoundaryEffect(
        storage.updateDenseVectors([{ id: uuid(1), dense: vector() }]),
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(requests).toHaveLength(2);
  });

  test("tries a refused vector update only once more", async () => {
    const { storage, requests } = createTestQdrantHttp(({ method }) =>
      method === "PUT"
        ? new Response(null, { status: 404 })
        : [{ id: uuid(1) }],
    );
    await expect(
      runBoundaryEffect(
        storage.updateDenseVectors([
          { id: uuid(1), dense: vector() },
          { id: uuid(2), dense: vector() },
        ]),
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(requests.map(({ method }) => method)).toEqual([
      "PUT",
      "POST",
      "PUT",
    ]);
  });

  test("a stop ends the read of the points after a refused vector update", async () => {
    const { storage, requests, signals } = createTestQdrantHttp(({ method }) =>
      method === "PUT"
        ? new Response(null, { status: 404 })
        : new Promise<never>(() => undefined),
    );
    const controller = new AbortController();
    const update = runBoundaryEffect(
      storage.updateDenseVectors([{ id: uuid(1), dense: vector() }]),
      { signal: controller.signal },
    );
    const ended = expect(update).rejects.toThrow("Request cancelled");
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    controller.abort();
    await ended;
    expect(signals[1].aborted).toBe(true);
  });

  test("sends no request for empty input", async () => {
    const { storage, requests } = createTestQdrantHttp();
    await runBoundaryEffect(storage.upsertPoints([]));
    await runBoundaryEffect(storage.syncPoints([]));
    await runBoundaryEffect(storage.updateDenseVectors([]));
    await runBoundaryEffect(storage.deletePoints([]));
    await runBoundaryEffect(storage.queryBatch([]));
    expect(requests).toEqual([]);
  });

  test("refuses relational payload and a write that did not complete", async () => {
    const { storage } = createTestQdrantHttp(() => ({
      status: "acknowledged",
    }));
    await expect(
      runBoundaryEffect(storage.setPayload({}, { title: "secret" } as never)),
    ).rejects.toThrow("Qdrant payload must not contain relational metadata");
    await expect(
      runBoundaryEffect(storage.deletePoints([uuid(1)])),
    ).rejects.toThrow("Qdrant write was not completed");
  });
});

describe("Qdrant queries", () => {
  const filter = { must: [{ key: "user_ids", match: { value: uuid(9) } }] };
  const dense: QdrantSearchQuery = {
    kind: "dense",
    vector: vector(),
    filter,
    limit: 5,
    scoreThreshold: 0.2,
    hnswEf: 128,
  };
  const lexical: QdrantSearchQuery = {
    kind: "lexical",
    text: "sourdough",
    filter,
    limit: 3,
  };
  const denseRequest = {
    query: vector(),
    using: "dense",
    filter,
    limit: 5,
    with_payload: ["content_id", "revision", "chunk_type"],
    with_vector: false,
    score_threshold: 0.2,
    params: { hnsw_ef: 128 },
  };
  const lexicalRequest = {
    query: { text: "sourdough", model: "qdrant/bm25" },
    using: "lexical",
    filter,
    limit: 3,
    with_payload: ["content_id", "revision", "chunk_type"],
    with_vector: false,
  };
  const hit = {
    id: uuid(1),
    score: 0.5,
    payload: { content_id: uuid(2), revision: 4, chunk_type: "text" },
  };

  test("sends a batch and maps each hit", async () => {
    const { storage, requests } = createTestQdrantHttp(() => [
      { points: [{ ...hit, version: 3 }] },
      { points: [] },
    ]);
    await expect(
      runBoundaryEffect(storage.queryBatch([dense, lexical])),
    ).resolves.toEqual([[hit], []]);
    expect(requests).toEqual([
      {
        method: "POST",
        path: `${COLLECTION}/points/query/batch`,
        body: { searches: [denseRequest, lexicalRequest] },
      },
    ]);
  });

  test("reads chunk scores without payload", async () => {
    const { storage, requests } = createTestQdrantHttp(() => ({
      points: [{ id: uuid(1), score: 0.5 }],
    }));
    await expect(
      runBoundaryEffect(storage.queryChunkScores(lexical)),
    ).resolves.toEqual([{ id: uuid(1), score: 0.5 }]);
    expect(requests).toEqual([
      {
        method: "POST",
        path: `${COLLECTION}/points/query`,
        body: { ...lexicalRequest, with_payload: false },
      },
    ]);
  });

  test("reads batched chunk scores without payload and with quantization rescore disabled", async () => {
    const { storage, requests } = createTestQdrantHttp(() => [
      { points: [{ id: uuid(1), score: 0.8 }] },
    ]);
    await expect(
      Effect.runPromise(
        storage.queryChunkScoresBatch([
          { ...dense, hnswEf: 256, quantizationRescore: false },
        ]),
      ),
    ).resolves.toEqual([[{ id: uuid(1), score: 0.8 }]]);
    expect(requests).toEqual([
      {
        method: "POST",
        path: `${COLLECTION}/points/query/batch`,
        body: {
          searches: [
            {
              ...denseRequest,
              with_payload: false,
              params: { hnsw_ef: 256, quantization: { rescore: false } },
            },
          ],
        },
      },
    ]);
  });

  test("groups hits by content", async () => {
    const { storage, requests } = createTestQdrantHttp(() => ({
      groups: [{ id: uuid(2), hits: [hit] }],
    }));
    const query = { ...dense, groupBy: "content_id" as const, groupSize: 2 };
    await expect(
      runBoundaryEffect(storage.queryGroupsBatch([query])),
    ).resolves.toEqual([[{ id: uuid(2), hits: [hit] }]]);
    expect(requests).toEqual([
      {
        method: "POST",
        path: `${COLLECTION}/points/query/groups`,
        body: { ...denseRequest, group_by: "content_id", group_size: 2 },
      },
    ]);
  });

  test.each([
    ["Qdrant query limit must be positive", { ...lexical, limit: 0 }],
    ["Qdrant lexical query must not be empty", { ...lexical, text: " " }],
    [
      "Invalid Qdrant score threshold",
      { ...lexical, scoreThreshold: Number.NaN },
    ],
    ["Invalid Qdrant HNSW search width", { ...dense, hnswEf: 0 }],
  ])("refuses an invalid query: %s", async (message, query) => {
    const { storage, requests } = createTestQdrantHttp();
    await expect(
      runBoundaryEffect(storage.queryBatch([query])),
    ).rejects.toThrow(message);
    expect(requests).toEqual([]);
  });

  test("refuses hits without a score", async () => {
    const { storage } = createTestQdrantHttp(() => [
      { points: [{ id: uuid(1), payload: hit.payload }] },
    ]);
    await expect(
      runBoundaryEffect(storage.queryBatch([lexical])),
    ).rejects.toThrow("Invalid Qdrant query point fields");
  });

  test("counts points and warms the scope of one library", async () => {
    const { storage, requests } = createTestQdrantHttp(({ path }) => {
      if (path.endsWith("/count")) return { count: 7 };
      return { points: [{ id: uuid(1) }] };
    });
    await expect(runBoundaryEffect(storage.countPoints(filter))).resolves.toBe(
      7,
    );
    await Effect.runPromise(storage.warmLibraryIndex(filter));
    expect(requests).toEqual([
      {
        method: "POST",
        path: `${COLLECTION}/points/count`,
        body: { exact: true, filter },
      },
      {
        method: "POST",
        path: `${COLLECTION}/points/scroll?timeout=5`,
        body: {
          filter: { must: [filter, { has_vector: "dense" }] },
          limit: 1,
          with_payload: false,
          with_vector: false,
        },
      },
      {
        method: "POST",
        path: `${COLLECTION}/points/query?timeout=5`,
        body: {
          query: uuid(1),
          using: "dense",
          filter,
          params: { hnsw_ef: 64, quantization: { rescore: false } },
          limit: 1,
          with_payload: false,
          with_vector: false,
        },
      },
    ]);
  });

  test.each(["ram", "tenant-ram"])(
    "does not warm the index in %s memory mode",
    async (mode) => {
      vi.stubEnv("MEMEX_PERF_QDRANT_MEMORY_MODE", mode);
      const { storage, requests } = createTestQdrantHttp();
      await Effect.runPromise(storage.warmLibraryIndex(filter));
      expect(requests).toEqual([]);
    },
  );
});
