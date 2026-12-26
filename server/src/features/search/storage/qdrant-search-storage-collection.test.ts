import { afterEach, describe, expect, test, vi } from "vitest";
import { QdrantHttpError } from "../../core/utils/qdrant-http-error";
import { QdrantSearchStorage } from "./qdrant-search-storage";
import {
  testQdrantHttp,
  type QdrantHttpRequest,
} from "../utils/test-qdrant-http";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";

const createTestQdrantHttp = testQdrantHttp(
  (config) => new QdrantSearchStorage(config),
);

const COLLECTION = "/collections/memex_test";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("Qdrant endpoint", () => {
  const config = { apiKey: "key", collection: "memex_v1" };

  test("accepts HTTPS and private network hosts only", () => {
    vi.stubEnv("QDRANT_PRIVATE_HTTP_HOST", "qdrant");
    for (const endpoint of [
      "https://qdrant.example.com",
      "http://localhost:6333",
      "http://127.0.0.1:6333",
      "http://[::1]:6333",
      "http://[fd12::1]:6333",
      "http://qdrant.railway.internal:6333",
      "http://10.0.0.4:6333",
      "http://172.16.0.1:6333",
      "http://192.168.1.1:6333",
      "http://qdrant:6333",
    ]) {
      expect(
        () => new QdrantSearchStorage({ ...config, endpoint }),
      ).not.toThrow();
    }
    for (const endpoint of [
      "http://qdrant.example.com",
      "http://172.32.0.1:6333",
      "http://other:6333",
    ]) {
      expect(() => new QdrantSearchStorage({ ...config, endpoint })).toThrow(
        "Qdrant requires HTTPS except for private network hosts",
      );
    }
  });

  test("refuses credentials, bad collection names and bad timeouts", () => {
    const endpoint = "https://qdrant.test";
    expect(
      () =>
        new QdrantSearchStorage({
          ...config,
          endpoint: "https://user:pass@qdrant.test",
        }),
    ).toThrow("must not contain credentials");
    expect(
      () => new QdrantSearchStorage({ ...config, endpoint, collection: "a/b" }),
    ).toThrow("a valid versioned collection name");
    expect(
      () => new QdrantSearchStorage({ ...config, endpoint, apiKey: " " }),
    ).toThrow("Qdrant requires an API key");
    expect(
      () => new QdrantSearchStorage({ ...config, endpoint, timeoutMs: 0 }),
    ).toThrow("Qdrant timeout must be a positive integer");
  });

  test("names the sync target", () => {
    const { storage } = createTestQdrantHttp();
    expect(storage.getSyncTarget()).toBe(
      "https://qdrant.test/collections/memex_test",
    );
  });
});

describe("Qdrant collection setup", () => {
  const shards = (state: string) => ({
    shard_count: 1,
    local_shards: [{ shard_id: 0, points_count: 0, state }],
    remote_shards: [],
    shard_transfers: [],
  });

  /** Answers as a Qdrant server that keeps the collection it was given. */
  function createCollectionServer(initial?: Record<string, unknown>) {
    let collection = initial;
    return ({ method, path, body }: QdrantHttpRequest) => {
      if (path.endsWith("/exists")) return { exists: collection != null };
      if (path.endsWith("/cluster")) return shards("Active");
      if (path === COLLECTION && method === "PUT") {
        const created = body as Record<string, unknown>;
        collection = {
          status: "green",
          config: {
            params: {
              vectors: created.vectors,
              sparse_vectors: created.sparse_vectors,
              on_disk_payload: created.on_disk_payload,
            },
            quantization_config: created.quantization_config,
            hnsw_config: created.hnsw_config,
          },
          payload_schema: {},
        };
        return true;
      }
      if (path === COLLECTION && method === "GET") return collection;
      if (path === COLLECTION && method === "PATCH") return true;
      return { status: "completed" };
    };
  }

  const describeRequest = ({ method, path }: QdrantHttpRequest) =>
    `${method} ${path}`;

  test("creates the collection and each payload index", async () => {
    const { storage, requests } = createTestQdrantHttp(
      createCollectionServer(),
    );
    await runBoundaryEffect(storage.ensureCollection());

    expect(requests.map(describeRequest)).toEqual([
      `GET ${COLLECTION}/exists`,
      `PUT ${COLLECTION}`,
      `GET ${COLLECTION}`,
      ...Array<string>(4).fill(`PUT ${COLLECTION}/index?wait=true`),
    ]);
    expect(requests[1].body).toEqual({
      vectors: { dense: { size: 1536, distance: "Cosine", on_disk: true } },
      sparse_vectors: {
        lexical: { modifier: "idf", index: { on_disk: false } },
      },
      quantization_config: {
        scalar: { type: "int8", quantile: 0.99, always_ram: false },
      },
      on_disk_payload: true,
      hnsw_config: { m: 16, ef_construct: 100 },
      replication_factor: 1,
      write_consistency_factor: 1,
    });
    expect(requests.slice(3).map(({ body }) => body)).toEqual([
      {
        field_name: "content_id",
        field_schema: { type: "keyword", on_disk: true },
      },
      {
        field_name: "revision",
        field_schema: { type: "integer", on_disk: true },
      },
      {
        field_name: "chunk_type",
        field_schema: { type: "keyword", on_disk: true },
      },
      {
        field_name: "user_ids",
        field_schema: { type: "uuid", is_tenant: true, on_disk: false },
      },
    ]);
  });

  test.each([
    ["ram", true, false, false, undefined, "keyword", "uuid"],
    [
      "tenant-ram",
      true,
      true,
      false,
      undefined,
      { type: "keyword", on_disk: true },
      { type: "uuid", is_tenant: true, on_disk: false },
    ],
    [
      "balanced",
      true,
      true,
      true,
      true,
      { type: "keyword", on_disk: true },
      { type: "uuid", on_disk: true },
    ],
    [
      "disk",
      false,
      true,
      true,
      true,
      { type: "keyword", on_disk: true },
      { type: "uuid", on_disk: true },
    ],
  ])(
    "applies the %s memory mode to a new collection",
    async (
      mode,
      alwaysRam,
      onDiskPayload,
      sparseOnDisk,
      hnsw,
      index,
      userIdsIndex,
    ) => {
      vi.stubEnv("MEMEX_PERF_QDRANT_MEMORY_MODE", mode);
      const { storage, requests } = createTestQdrantHttp(
        createCollectionServer(),
      );
      await runBoundaryEffect(storage.ensureCollection());
      expect(requests[1].body).toMatchObject({
        vectors: { dense: { on_disk: true } },
        sparse_vectors: { lexical: { index: { on_disk: sparseOnDisk } } },
        quantization_config: { scalar: { always_ram: alwaysRam } },
        on_disk_payload: onDiskPayload,
      });
      expect(
        (requests[1].body as { hnsw_config: { on_disk?: boolean } }).hnsw_config
          .on_disk,
      ).toBe(hnsw);
      expect(requests[3].body).toEqual({
        field_name: "content_id",
        field_schema: index,
      });
      expect(requests[6].body).toEqual({
        field_name: "user_ids",
        field_schema: userIdsIndex,
      });
    },
  );

  test("upgrading tenant to tenant-ram only patches quantization_config", async () => {
    vi.stubEnv("MEMEX_PERF_QDRANT_MEMORY_MODE", "tenant-ram");
    const tenantExisting = existing({
      config: {
        params: {
          vectors: { dense: { size: 1536, distance: "Cosine", on_disk: true } },
          sparse_vectors: {
            lexical: { modifier: "idf", index: { on_disk: false } },
          },
          on_disk_payload: true,
        },
        quantization_config: {
          scalar: { type: "int8", quantile: 0.99, always_ram: false },
        },
        hnsw_config: { on_disk: false },
      },
      payload_schema: {
        content_id: { data_type: "keyword", params: { on_disk: true } },
        revision: { data_type: "integer", params: { on_disk: true } },
        chunk_type: { data_type: "keyword", params: { on_disk: true } },
        user_ids: {
          data_type: "uuid",
          params: { is_tenant: true, on_disk: false },
        },
      },
    });
    const { storage, requests } = createTestQdrantHttp(
      createCollectionServer(tenantExisting),
    );
    await runBoundaryEffect(storage.ensureCollection());
    expect(requests.map(describeRequest)).toEqual([
      `GET ${COLLECTION}/exists`,
      `GET ${COLLECTION}/cluster`,
      `GET ${COLLECTION}`,
      `PATCH ${COLLECTION}`,
    ]);
    expect(requests[3].body).toEqual({
      quantization_config: {
        scalar: { type: "int8", quantile: 0.99, always_ram: true },
      },
    });
  });

  test("refuses an unknown memory mode before a request", async () => {
    vi.stubEnv("MEMEX_PERF_QDRANT_MEMORY_MODE", "fast");
    const { storage, requests } = createTestQdrantHttp();
    await expect(runBoundaryEffect(storage.ensureCollection())).rejects.toThrow(
      'Invalid MEMEX_PERF_QDRANT_MEMORY_MODE "fast"',
    );
    expect(requests).toEqual([]);
  });

  const existing = (overrides: Record<string, unknown> = {}) => ({
    status: "green",
    config: {
      params: {
        vectors: { dense: { size: 1536, distance: "Cosine", on_disk: false } },
        sparse_vectors: {
          lexical: { modifier: "idf", index: { on_disk: true } },
        },
        on_disk_payload: false,
      },
      quantization_config: {
        scalar: { type: "int8", quantile: 0.99, always_ram: true },
      },
      hnsw_config: { on_disk: true },
    },
    payload_schema: {
      content_id: { data_type: "keyword", params: { on_disk: true } },
      revision: { data_type: "integer", params: { on_disk: true } },
      chunk_type: { data_type: "keyword", params: { on_disk: true } },
      user_ids: { data_type: "uuid", params: { on_disk: true } },
    },
    ...overrides,
  });

  test("patches an existing collection and replaces a changed index", async () => {
    const { storage, requests } = createTestQdrantHttp(
      createCollectionServer(existing()),
    );
    await runBoundaryEffect(storage.ensureCollection());
    expect(requests.map(describeRequest)).toEqual([
      `GET ${COLLECTION}/exists`,
      `GET ${COLLECTION}/cluster`,
      `GET ${COLLECTION}`,
      `PATCH ${COLLECTION}`,
      `DELETE ${COLLECTION}/index/user_ids?wait=true`,
      `PUT ${COLLECTION}/index?wait=true`,
    ]);
    expect(requests[3].body).toEqual({
      vectors: { dense: { on_disk: true } },
      quantization_config: {
        scalar: { type: "int8", quantile: 0.99, always_ram: false },
      },
      sparse_vectors: { lexical: { index: { on_disk: false } } },
      params: { on_disk_payload: true },
      hnsw_config: { on_disk: false },
    });
  });

  test("refuses an incompatible collection or payload index", async () => {
    const wrongVectors = existing();
    wrongVectors.config.params.vectors.dense.size = 768;
    await expect(
      runBoundaryEffect(
        createTestQdrantHttp(
          createCollectionServer(wrongVectors),
        ).storage.ensureCollection(),
      ),
    ).rejects.toThrow("Qdrant collection is incompatible");
    const wrongIndex = existing();
    wrongIndex.payload_schema.content_id.data_type = "integer";
    await expect(
      runBoundaryEffect(
        createTestQdrantHttp(
          createCollectionServer(wrongIndex),
        ).storage.ensureCollection(),
      ),
    ).rejects.toThrow(
      "Qdrant payload index content_id has an incompatible type",
    );
  });

  /** Another process creates the collection between the check and the PUT. */
  function lostCreation(
    info: Record<string, unknown>,
    failures: Record<string, number> = {},
  ) {
    const server = createCollectionServer(info);
    return createTestQdrantHttp((request) => {
      if (request.path.endsWith("/exists")) return { exists: false };
      const status = { [`PUT ${COLLECTION}`]: 409, ...failures }[
        describeRequest(request)
      ];
      return status ? new Response(null, { status }) : server(request);
    });
  }

  test("uses the collection that another process created first", async () => {
    const { storage, requests } = lostCreation({
      ...existing(),
      payload_schema: {},
    });
    await runBoundaryEffect(storage.ensureCollection());
    expect(requests.map(describeRequest)).toEqual([
      `GET ${COLLECTION}/exists`,
      `PUT ${COLLECTION}`,
      `GET ${COLLECTION}/cluster`,
      `GET ${COLLECTION}`,
      `PATCH ${COLLECTION}`,
      ...Array<string>(4).fill(`PUT ${COLLECTION}/index?wait=true`),
    ]);
  });

  test("waits until the shards of a new collection are active", async () => {
    const server = createCollectionServer(existing());
    const states = ["Initializing", "Initializing", "Active"];
    let state = "";
    const { storage, requests } = createTestQdrantHttp((request) => {
      if (request.path.endsWith("/cluster"))
        return shards((state = states.shift()!));
      // Qdrant answers a read with 500 until the shard is active.
      if (describeRequest(request) === `GET ${COLLECTION}` && states.length)
        return new Response(null, { status: 500 });
      return server(request);
    });
    await runBoundaryEffect(storage.ensureCollection());
    expect(state).toBe("Active");
    expect(requests.slice(0, 5).map(describeRequest)).toEqual([
      `GET ${COLLECTION}/exists`,
      ...Array<string>(3).fill(`GET ${COLLECTION}/cluster`),
      `GET ${COLLECTION}`,
    ]);
  });

  test("fails when the shards never become active", async () => {
    vi.useFakeTimers();
    const server = createCollectionServer(existing());
    const { storage, requests } = createTestQdrantHttp((request) =>
      request.path.endsWith("/cluster")
        ? shards("Initializing")
        : server(request),
    );
    const failed = expect(
      runBoundaryEffect(storage.ensureCollection()),
    ).rejects.toThrow("Qdrant collection did not become ready");
    await vi.advanceTimersByTimeAsync(30_000);
    await failed;
    expect(describeRequest(requests.at(-1)!)).toBe(`GET ${COLLECTION}/cluster`);
  });

  test("aborts a pending shard request when the wait ends", async () => {
    vi.useFakeTimers();
    const { storage, requests, signals } = createTestQdrantHttp(
      ({ path }) =>
        path.endsWith("/exists")
          ? { exists: true }
          : new Promise<never>(() => {}),
      { timeoutMs: 60_000 },
    );
    const failed = expect(
      runBoundaryEffect(storage.ensureCollection()),
    ).rejects.toThrow("Qdrant collection did not become ready");
    await vi.advanceTimersByTimeAsync(30_000);
    await failed;
    expect(requests).toHaveLength(2);
    expect(signals[1].aborted).toBe(true);
  });

  test("refuses an incompatible collection that another process created", async () => {
    const wrongVectors = existing();
    wrongVectors.config.params.vectors.dense.size = 768;
    await expect(
      runBoundaryEffect(lostCreation(wrongVectors).storage.ensureCollection()),
    ).rejects.toThrow("Qdrant collection is incompatible");
  });

  test.each([
    ["a creation error other than a conflict", 500, `PUT ${COLLECTION}`],
    ["a conflict of a later request", 409, `PATCH ${COLLECTION}`],
  ])("reports %s", async (_name, status, failed) => {
    const { storage, requests } = lostCreation(existing(), {
      [failed]: status,
    });
    await expect(
      runBoundaryEffect(storage.ensureCollection()),
    ).rejects.toMatchObject({ status });
    expect(describeRequest(requests.at(-1)!)).toBe(failed);
  });

  test("reports the state and the storage of the collection", async () => {
    const { storage } = createTestQdrantHttp(() => ({
      ...existing(),
      optimizer_status: "ok",
      points_count: 12,
    }));
    await expect(
      runBoundaryEffect(storage.getCollectionInfo()),
    ).resolves.toEqual({
      status: "green",
      optimizerStatus: "ok",
      pointsCount: 12,
      indexedVectorsCount: null,
      storage: {
        denseOnDisk: false,
        lexicalIndexOnDisk: true,
        onDiskPayload: false,
        quantization: {
          scalar: { type: "int8", quantile: 0.99, always_ram: true },
        },
      },
    });
  });
});

describe("Qdrant snapshots and metrics", () => {
  test("creates, lists and deletes snapshots", async () => {
    const snapshot = {
      name: "memex.snapshot",
      size: 10,
      creation_time: "2026-12-01T10:00:00",
    };
    const { storage, requests } = createTestQdrantHttp(({ method }) =>
      method === "POST" ? snapshot : method === "GET" ? [snapshot] : true,
    );
    const mapped = {
      name: "memex.snapshot",
      size: 10,
      checksum: null,
      creationTime: "2026-12-01T10:00:00Z",
    };
    await expect(runBoundaryEffect(storage.createSnapshot())).resolves.toEqual(
      mapped,
    );
    await expect(runBoundaryEffect(storage.listSnapshots())).resolves.toEqual([
      mapped,
    ]);
    await runBoundaryEffect(storage.deleteSnapshot("memex.snapshot"));
    await expect(
      runBoundaryEffect(storage.deleteSnapshot("..")),
    ).rejects.toThrow("Invalid Qdrant snapshot name");
    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      `POST ${COLLECTION}/snapshots?wait=true`,
      `GET ${COLLECTION}/snapshots`,
      `DELETE ${COLLECTION}/snapshots/memex.snapshot?wait=true`,
    ]);
  });

  test("reads the memory metrics from the text endpoint", async () => {
    const { storage, requests } = createTestQdrantHttp(
      () =>
        new Response(
          "# HELP memory\nmemory_active_bytes 12\nmemory_resident_bytes 3.5e+2\nother 1\n",
        ),
    );
    await expect(
      runBoundaryEffect(storage.getMemoryMetrics()),
    ).resolves.toEqual({
      memory_active_bytes: 12,
      memory_resident_bytes: 350,
    });
    expect(requests).toEqual([{ method: "GET", path: "/metrics" }]);
  });
});

describe("Qdrant requests", () => {
  test("sends the API key and hides the response of a failed request", async () => {
    const { storage, headers } = createTestQdrantHttp(
      () => new Response("query text", { status: 500 }),
    );
    await expect(runBoundaryEffect(storage.countPoints())).rejects.toThrow(
      new QdrantHttpError("POST", 500),
    );
    expect(headers[0].get("api-key")).toBe("test-key");
  });

  test("refuses an envelope without an ok status", async () => {
    const { storage } = createTestQdrantHttp(() =>
      Response.json({ status: { error: "bad" } }),
    );
    await expect(runBoundaryEffect(storage.countPoints())).rejects.toThrow(
      "Qdrant returned an unsuccessful response",
    );
  });

  test("aborts with the caller and reports its own timeout", async () => {
    vi.useFakeTimers();
    const pending = () => new Promise<never>(() => {});
    const controller = new AbortController();
    const aborted = createTestQdrantHttp(pending);
    const query = runBoundaryEffect(
      aborted.storage.queryBatch([
        { kind: "lexical", text: "a", filter: {}, limit: 1 },
      ]),
      { signal: controller.signal },
    );
    controller.abort();
    await expect(query).rejects.toThrow("Request cancelled");
    expect(aborted.signals[0].aborted).toBe(true);

    const slow = createTestQdrantHttp(pending, { timeoutMs: 40 });
    const count = expect(
      runBoundaryEffect(slow.storage.countPoints()),
    ).rejects.toThrow("Qdrant request timed out after 40ms");
    await vi.advanceTimersByTimeAsync(40);
    await count;
    expect(slow.signals[0].aborted).toBe(true);

    const warm = expect(
      runBoundaryEffect(slow.storage.warmConnection({ timeoutMs: 15 })),
    ).rejects.toThrow("Qdrant request timed out after 15ms");
    await vi.advanceTimersByTimeAsync(15);
    await warm;
    expect(slow.requests.at(-1)).toEqual({ method: "GET", path: "/readyz" });
  });
});
