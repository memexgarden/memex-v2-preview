import { Effect } from "effect";
import { normalizeNamedEntityText } from "@app/common/features/named-entities/types";
import { createQdrantCollectionEffect } from "../../core/utils/create-qdrant-collection";
import { QdrantHttpError } from "../../core/utils/qdrant-http-error";
import { buildPgTrgmSparseVector } from "../utils/pg-trigram-similarity";
import {
  chunkArray,
  MAX_ENTITY_FILTER_CHUNK_SIZE,
  planFilterSearches,
  planMentionSearches,
  rankMentionMatches,
  selectFilterMatches,
  type QdrantQueryBatchResult,
  type QdrantQueryPoint,
} from "../utils/qdrant-alias-matching";
import type { QdrantNamedEntityAliasRecord } from "./types";
import type {
  QdrantAliasPointPayload,
  QdrantNamedEntityMentionInput,
  QdrantNamedEntityCandidateMatch,
} from "../types";

export const DEFAULT_QDRANT_NAMED_ENTITIES_COLLECTION =
  "memex_named_entities_v1";

export interface QdrantNamedEntitiesConfig {
  endpoint: string;
  apiKey?: string;
  collection: string;
  memoryMode: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface QdrantScrollResult {
  points?: Array<{ id?: string | number }>;
  next_page_offset?: string | number | null;
}

export class QdrantNamedEntitiesStorage {
  private readonly endpoint: string;
  private readonly apiKey: string | undefined;
  private readonly collection: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private collectionEnsured = false;

  constructor(private readonly deps: QdrantNamedEntitiesConfig) {
    if (!deps.endpoint.trim()) {
      throw new Error("Qdrant endpoint is required");
    }
    if (!deps.collection.trim()) {
      throw new Error("Qdrant named-entities collection is required");
    }
    this.endpoint = deps.endpoint.replace(/\/+$/, "");
    this.apiKey = deps.apiKey?.trim() || undefined;
    this.collection = deps.collection.trim();
    this.timeoutMs = deps.timeoutMs ?? 30_000;
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  getCollectionName(): string {
    return this.collection;
  }

  ensureCollection(options?: {
    force?: boolean;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (this.collectionEnsured && !options?.force) return;
      const rawMode = this.deps.memoryMode.trim().toLowerCase();
      if (
        rawMode &&
        !["disk", "tenant", "tenant-ram", "balanced", "ram"].includes(rawMode)
      ) {
        return yield* Effect.fail(
          new Error(
            `Invalid MEMEX_PERF_QDRANT_MEMORY_MODE "${rawMode}": expected disk, tenant, tenant-ram, balanced, or ram`,
          ),
        );
      }
      const onDisk = rawMode === "disk" || rawMode === "balanced";
      const collectionPath = `/collections/${encodeURIComponent(this.collection)}`;
      yield* createQdrantCollectionEffect({
        request: (method, path, body) => this.request(method, path, body),
        collectionPath,
        definition: {
          sparse_vectors: {
            trigrams: { index: { on_disk: onDisk } },
            lexical: { modifier: "idf", index: { on_disk: onDisk } },
          },
          // Without a memory mode, keep Qdrant's default payload storage.
          ...(rawMode ? { on_disk_payload: onDisk } : {}),
        },
      });

      const info = yield* this.request<{
        config?: {
          params?: {
            on_disk_payload?: boolean;
            sparse_vectors?: {
              trigrams?: { index?: { on_disk?: boolean } };
              lexical?: { index?: { on_disk?: boolean } };
            };
          };
        };
        payload_schema?: Record<
          string,
          { params?: { on_disk?: boolean } } | undefined
        >;
      }>("GET", collectionPath);

      const params = info?.config?.params;
      const trigramsOnDisk = Boolean(
        params?.sparse_vectors?.trigrams?.index?.on_disk,
      );
      const lexicalOnDisk = Boolean(
        params?.sparse_vectors?.lexical?.index?.on_disk,
      );
      const payloadOnDisk = Boolean(params?.on_disk_payload);
      const patch: Record<string, unknown> = {};
      if (trigramsOnDisk !== onDisk || lexicalOnDisk !== onDisk) {
        patch.sparse_vectors = {
          trigrams: { index: { on_disk: onDisk } },
          lexical: { index: { on_disk: onDisk } },
        };
      }
      if (rawMode && payloadOnDisk !== onDisk) {
        patch.params = { on_disk_payload: onDisk };
      }
      if (Object.keys(patch).length > 0) {
        yield* this.request("PATCH", collectionPath, patch);
      }

      const indexSpecs: Array<{
        field_name: string;
        field_schema: string | Record<string, unknown>;
      }> = [
        { field_name: "named_entity_id", field_schema: "uuid" },
        { field_name: "normalized_alias", field_schema: "keyword" },
        {
          field_name: "alias_text",
          field_schema: {
            type: "text",
            tokenizer: "prefix",
            min_token_len: 1,
            lowercase: true,
          },
        },
        { field_name: "kind", field_schema: "keyword" },
        { field_name: "extraction_certainty", field_schema: "keyword" },
      ];
      const payloadSchema = info?.payload_schema ?? {};
      for (const spec of indexSpecs) {
        const existing = payloadSchema[spec.field_name];
        if (existing) {
          const existingOnDisk = Boolean(existing.params?.on_disk);
          if (existingOnDisk === onDisk) {
            continue;
          }
          yield* this.request(
            "DELETE",
            `${collectionPath}/index/${encodeURIComponent(spec.field_name)}?wait=true`,
          );
        }
        const fieldSchema = onDisk
          ? typeof spec.field_schema === "string"
            ? { type: spec.field_schema, on_disk: true }
            : { ...spec.field_schema, on_disk: true }
          : spec.field_schema;
        yield* this.request("PUT", `${collectionPath}/index?wait=true`, {
          field_name: spec.field_name,
          field_schema: fieldSchema,
        });
      }
      this.collectionEnsured = true;
    });
  }

  upsertAliases(
    aliases: QdrantNamedEntityAliasRecord[],
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (aliases.length === 0) {
        return;
      }
      yield* this.ensureCollection();
      const collectionPath = `/collections/${encodeURIComponent(this.collection)}`;
      for (const batch of chunkArray(aliases, 256)) {
        const points = batch.map((record) => {
          const normalized =
            record.normalizedAlias || normalizeNamedEntityText(record.alias);
          const trigrams = buildPgTrgmSparseVector(normalized);
          const vector: Record<string, unknown> = {
            lexical: {
              text: normalized,
              model: "qdrant/bm25",
            },
          };
          if (trigrams.indices.length > 0) {
            vector.trigrams = trigrams;
          }
          return {
            id: record.id,
            vector,
            payload: {
              named_entity_id: record.namedEntityId,
              alias: record.alias,
              normalized_alias: normalized,
              alias_text: normalized,
              kind: record.kind,
              extraction_certainty: record.extractionCertainty,
              is_primary: record.isPrimary,
            } satisfies QdrantAliasPointPayload,
          };
        });
        yield* this.request("PUT", `${collectionPath}/points?wait=true`, {
          points,
        });
      }
    });
  }

  deleteByAliasIds(aliasIds: string[]): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const uniqueIds = [...new Set(aliasIds.filter(Boolean))];
      if (uniqueIds.length === 0) {
        return;
      }
      yield* this.ensureCollection();
      const collectionPath = `/collections/${encodeURIComponent(this.collection)}`;
      for (const chunk of chunkArray(uniqueIds, 1000)) {
        yield* this.request(
          "POST",
          `${collectionPath}/points/delete?wait=true`,
          {
            points: chunk,
          },
        );
      }
    });
  }

  deleteByNamedEntityIds(
    namedEntityIds: string[],
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const uniqueIds = [...new Set(namedEntityIds.filter(Boolean))];
      if (uniqueIds.length === 0) {
        return;
      }
      yield* this.ensureCollection();
      const collectionPath = `/collections/${encodeURIComponent(this.collection)}`;
      for (const chunk of chunkArray(uniqueIds, MAX_ENTITY_FILTER_CHUNK_SIZE)) {
        yield* this.request(
          "POST",
          `${collectionPath}/points/delete?wait=true`,
          {
            filter: {
              must: [
                {
                  key: "named_entity_id",
                  match: { any: chunk },
                },
              ],
            },
          },
        );
      }
    });
  }

  retrieveAliasPayloads(
    aliasIds: string[],
  ): Effect.Effect<Map<string, QdrantAliasPointPayload>, unknown> {
    return Effect.gen({ self: this }, function* () {
      const uniqueIds = [...new Set(aliasIds.filter(Boolean))];
      const payloads = new Map<string, QdrantAliasPointPayload>();
      if (uniqueIds.length === 0) {
        return payloads;
      }
      yield* this.ensureCollection();
      const collectionPath = `/collections/${encodeURIComponent(this.collection)}`;
      for (const chunk of chunkArray(uniqueIds, 500)) {
        const points =
          (yield* this.request<QdrantQueryPoint[]>(
            "POST",
            `${collectionPath}/points`,
            {
              ids: chunk,
              with_payload: true,
              with_vector: false,
            },
          )) ?? [];
        for (const point of points) {
          if (typeof point.id === "string" && point.payload) {
            payloads.set(point.id, point.payload);
          }
        }
      }
      return payloads;
    });
  }

  scrollAliasIds(params?: {
    offset?: string | number | null;
    limit?: number;
  }): Effect.Effect<
    { ids: string[]; nextOffset: string | number | null },
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      yield* this.ensureCollection();
      const collectionPath = `/collections/${encodeURIComponent(this.collection)}`;
      const body: Record<string, unknown> = {
        limit: params?.limit ?? 500,
        with_payload: false,
        with_vector: false,
      };
      if (params?.offset !== undefined && params.offset !== null) {
        body.offset = params.offset;
      }
      const result = yield* this.request<QdrantScrollResult>(
        "POST",
        `${collectionPath}/points/scroll`,
        body,
      );
      const ids = (result?.points ?? []).flatMap((point) =>
        typeof point.id === "string" ? [point.id] : [],
      );
      return {
        ids,
        nextOffset: result?.next_page_offset ?? null,
      };
    });
  }

  countPoints(): Effect.Effect<number, unknown> {
    return Effect.gen({ self: this }, function* () {
      yield* this.ensureCollection();
      const collectionPath = `/collections/${encodeURIComponent(this.collection)}`;
      const result = yield* this.request<{ count?: number }>(
        "POST",
        `${collectionPath}/points/count`,
        { exact: true },
      );
      return typeof result?.count === "number" ? result.count : 0;
    });
  }

  /**
   * Matches query mentions against scoped Qdrant aliases. Prefix matches
   * require a length of at least 3. Fuzzy matches require a length of at
   * least 4 and a trigram similarity of at least 0.45. Results sort by
   * match method, then similarity, then alias.
   */
  matchQueryMentions(params: {
    mentions: QdrantNamedEntityMentionInput[];
    permittedEntityIds: string[];
    maxCandidatesPerMention?: number;
  }): Effect.Effect<QdrantNamedEntityCandidateMatch[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const plan = planMentionSearches(params);
      if (!plan) {
        return [];
      }
      return rankMentionMatches({
        plan,
        results: yield* this.queryBatchRaw(plan.searches),
        maxCandidatesPerMention: params.maxCandidatesPerMention ?? 32,
      });
    });
  }

  matchFilterQuery(params: {
    query: string;
    permittedEntityIds: string[];
    limit?: number;
  }): Effect.Effect<string[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const plan = planFilterSearches(params);
      if (!plan) {
        return [];
      }
      return selectFilterMatches({
        plan,
        results: yield* this.queryBatchRaw(plan.searches),
      });
    });
  }

  private queryBatchRaw(
    searches: Array<Record<string, unknown>>,
  ): Effect.Effect<QdrantQueryBatchResult[], unknown> {
    if (searches.length === 0) {
      return Effect.succeed([]);
    }
    const collectionPath = `/collections/${encodeURIComponent(this.collection)}`;
    return this.request<QdrantQueryBatchResult[]>(
      "POST",
      `${collectionPath}/points/query/batch`,
      { searches },
    ).pipe(Effect.map((results) => results ?? []));
  }

  private request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Effect.Effect<T, unknown> {
    const failed = (reason: string) =>
      new Error(
        `Qdrant named-entities request ${method} ${path} failed: ${reason}`,
      );
    return Effect.gen({ self: this }, function* () {
      const headers: Record<string, string> = {};
      if (body !== undefined) {
        headers["Content-Type"] = "application/json";
      }
      if (this.apiKey) {
        headers["api-key"] = this.apiKey;
      }
      const { response, text } = yield* Effect.tryPromise({
        try: async (signal) => {
          const answer = await this.fetchImpl(`${this.endpoint}${path}`, {
            method,
            headers,
            body: body !== undefined ? JSON.stringify(body) : undefined,
            signal,
          });
          return { response: answer, text: await answer.text() };
        },
        catch: (error) =>
          failed(error instanceof Error ? error.message : String(error)),
      }).pipe(
        Effect.timeoutOrElse({
          duration: this.timeoutMs,
          orElse: () => Effect.fail(failed("This operation was aborted")),
        }),
      );
      let parsed:
        | {
            result?: T;
            status?: { error?: string } | string;
          }
        | undefined;
      try {
        parsed = text ? (JSON.parse(text) as typeof parsed) : undefined;
      } catch {
        if (response.ok) {
          return yield* Effect.fail(
            new Error(
              `Qdrant named-entities ${method} ${path} returned invalid JSON`,
            ),
          );
        }
      }
      if (!response.ok) {
        const detail =
          (typeof parsed?.status === "object"
            ? parsed.status?.error
            : undefined) ||
          text ||
          response.statusText;
        return yield* Effect.fail(
          new QdrantHttpError(
            method,
            response.status,
            `Qdrant named-entities ${method} ${path} failed (${response.status}): ${detail}`,
          ),
        );
      }
      if (parsed?.result == null) {
        return yield* Effect.fail(
          new Error(
            `Qdrant named-entities ${method} ${path} returned no result`,
          ),
        );
      }
      return parsed.result;
    });
  }
}
