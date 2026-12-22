import { normalizeNamedEntityText } from "@app/common/features/named-entities/types";
import { buildPgTrgmSparseVector } from "../utils/pg-trigram-similarity";
import {
  chunkArray,
  MAX_ENTITY_FILTER_CHUNK_SIZE,
  planFilterSearches,
  planMentionSearches,
  rankMentionMatches,
  selectFilterMatches,
  type QdrantAliasPointPayload,
  type QdrantNamedEntityCandidateMatch,
  type QdrantNamedEntityMentionInput,
  type QdrantQueryBatchResult,
  type QdrantQueryPoint,
} from "../utils/qdrant-alias-matching";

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

export interface QdrantNamedEntityAliasRecord {
  id: string;
  namedEntityId: string;
  alias: string;
  normalizedAlias: string;
  kind: string;
  extractionCertainty: string;
  isPrimary: boolean;
}

interface QdrantScrollResult {
  points?: Array<{ id?: string | number }>;
  next_page_offset?: string | number | null;
}

export class QdrantNamedEntitiesStorage {
  private readonly endpoint: string;
  private readonly apiKey: string | undefined;
  private readonly collection: string;
  private readonly memoryMode: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private collectionEnsured = false;

  constructor(config: QdrantNamedEntitiesConfig) {
    if (!config.endpoint.trim()) {
      throw new Error("Qdrant endpoint is required");
    }
    if (!config.collection.trim()) {
      throw new Error("Qdrant named-entities collection is required");
    }
    this.endpoint = config.endpoint.replace(/\/+$/, "");
    this.apiKey = config.apiKey?.trim() || undefined;
    this.collection = config.collection.trim();
    this.memoryMode = config.memoryMode;
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  getCollectionName(): string {
    return this.collection;
  }

  async ensureCollection(options?: { force?: boolean }): Promise<void> {
    if (this.collectionEnsured && !options?.force) {
      return;
    }
    const rawMode = this.memoryMode.trim().toLowerCase();
    if (rawMode && !["disk", "tenant", "balanced", "ram"].includes(rawMode)) {
      throw new Error(
        `Invalid MEMEX_PERF_QDRANT_MEMORY_MODE "${rawMode}": expected disk, tenant, balanced, or ram`,
      );
    }
    const onDisk = rawMode === "disk" || rawMode === "balanced";
    const collectionPath = `/collections/${encodeURIComponent(this.collection)}`;
    const exists = await this.request<{ exists?: boolean }>(
      "GET",
      `${collectionPath}/exists`,
    );
    if (!exists?.exists) {
      await this.request("PUT", collectionPath, {
        sparse_vectors: {
          trigrams: { index: { on_disk: onDisk } },
          lexical: { modifier: "idf", index: { on_disk: onDisk } },
        },
        // Without a memory mode, keep Qdrant's default payload storage.
        ...(rawMode ? { on_disk_payload: onDisk } : {}),
      });
    }

    const info = await this.request<{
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
      await this.request("PATCH", collectionPath, patch);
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
        await this.request(
          "DELETE",
          `${collectionPath}/index/${encodeURIComponent(spec.field_name)}?wait=true`,
        );
      }
      const fieldSchema = onDisk
        ? typeof spec.field_schema === "string"
          ? { type: spec.field_schema, on_disk: true }
          : { ...spec.field_schema, on_disk: true }
        : spec.field_schema;
      await this.request("PUT", `${collectionPath}/index?wait=true`, {
        field_name: spec.field_name,
        field_schema: fieldSchema,
      });
    }
    this.collectionEnsured = true;
  }

  async upsertAliases(aliases: QdrantNamedEntityAliasRecord[]): Promise<void> {
    if (aliases.length === 0) {
      return;
    }
    await this.ensureCollection();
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
      await this.request("PUT", `${collectionPath}/points?wait=true`, {
        points,
      });
    }
  }

  async deleteByAliasIds(aliasIds: string[]): Promise<void> {
    const uniqueIds = [...new Set(aliasIds.filter(Boolean))];
    if (uniqueIds.length === 0) {
      return;
    }
    await this.ensureCollection();
    const collectionPath = `/collections/${encodeURIComponent(this.collection)}`;
    for (const chunk of chunkArray(uniqueIds, 1000)) {
      await this.request("POST", `${collectionPath}/points/delete?wait=true`, {
        points: chunk,
      });
    }
  }

  async deleteByNamedEntityIds(namedEntityIds: string[]): Promise<void> {
    const uniqueIds = [...new Set(namedEntityIds.filter(Boolean))];
    if (uniqueIds.length === 0) {
      return;
    }
    await this.ensureCollection();
    const collectionPath = `/collections/${encodeURIComponent(this.collection)}`;
    for (const chunk of chunkArray(uniqueIds, MAX_ENTITY_FILTER_CHUNK_SIZE)) {
      await this.request("POST", `${collectionPath}/points/delete?wait=true`, {
        filter: {
          must: [
            {
              key: "named_entity_id",
              match: { any: chunk },
            },
          ],
        },
      });
    }
  }

  async retrieveAliasPayloads(
    aliasIds: string[],
  ): Promise<Map<string, QdrantAliasPointPayload>> {
    const uniqueIds = [...new Set(aliasIds.filter(Boolean))];
    const payloads = new Map<string, QdrantAliasPointPayload>();
    if (uniqueIds.length === 0) {
      return payloads;
    }
    await this.ensureCollection();
    const collectionPath = `/collections/${encodeURIComponent(this.collection)}`;
    for (const chunk of chunkArray(uniqueIds, 500)) {
      const points =
        (await this.request<QdrantQueryPoint[]>(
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
  }

  async scrollAliasIds(params?: {
    offset?: string | number | null;
    limit?: number;
  }): Promise<{ ids: string[]; nextOffset: string | number | null }> {
    await this.ensureCollection();
    const collectionPath = `/collections/${encodeURIComponent(this.collection)}`;
    const body: Record<string, unknown> = {
      limit: params?.limit ?? 500,
      with_payload: false,
      with_vector: false,
    };
    if (params?.offset !== undefined && params.offset !== null) {
      body.offset = params.offset;
    }
    const result = await this.request<QdrantScrollResult>(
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
  }

  async countPoints(): Promise<number> {
    await this.ensureCollection();
    const collectionPath = `/collections/${encodeURIComponent(this.collection)}`;
    const result = await this.request<{ count?: number }>(
      "POST",
      `${collectionPath}/points/count`,
      { exact: true },
    );
    return typeof result?.count === "number" ? result.count : 0;
  }

  /**
   * Matches query mentions against scoped Qdrant aliases. Prefix matches
   * require a length of at least 3. Fuzzy matches require a length of at
   * least 4 and a trigram similarity of at least 0.45. Results sort by
   * match method, then similarity, then alias.
   */
  async matchQueryMentions(params: {
    mentions: QdrantNamedEntityMentionInput[];
    permittedEntityIds: string[];
    maxCandidatesPerMention?: number;
  }): Promise<QdrantNamedEntityCandidateMatch[]> {
    const plan = planMentionSearches(params);
    if (!plan) {
      return [];
    }
    return rankMentionMatches({
      plan,
      results: await this.queryBatchRaw(plan.searches),
      maxCandidatesPerMention: params.maxCandidatesPerMention ?? 32,
    });
  }

  async matchFilterQuery(params: {
    query: string;
    permittedEntityIds: string[];
    limit?: number;
  }): Promise<string[]> {
    const plan = planFilterSearches(params);
    if (!plan) {
      return [];
    }
    return selectFilterMatches({
      plan,
      results: await this.queryBatchRaw(plan.searches),
    });
  }

  private async queryBatchRaw(
    searches: Array<Record<string, unknown>>,
  ): Promise<QdrantQueryBatchResult[]> {
    if (searches.length === 0) {
      return [];
    }
    const collectionPath = `/collections/${encodeURIComponent(this.collection)}`;
    return (
      (await this.request<QdrantQueryBatchResult[]>(
        "POST",
        `${collectionPath}/points/query/batch`,
        { searches },
      )) ?? []
    );
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (this.apiKey) {
      headers["api-key"] = this.apiKey;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    let response: Response;
    let text: string;
    try {
      response = await this.fetchImpl(`${this.endpoint}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      text = await response.text();
    } catch (error) {
      throw new Error(
        `Qdrant named-entities request ${method} ${path} failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      clearTimeout(timeout);
    }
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
        throw new Error(
          `Qdrant named-entities ${method} ${path} returned invalid JSON`,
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
      throw new Error(
        `Qdrant named-entities ${method} ${path} failed (${response.status}): ${detail}`,
      );
    }
    if (parsed?.result == null) {
      throw new Error(
        `Qdrant named-entities ${method} ${path} returned no result`,
      );
    }
    return parsed.result;
  }
}

export type QdrantNamedEntitiesStorageInterface = Pick<
  QdrantNamedEntitiesStorage,
  | "getCollectionName"
  | "ensureCollection"
  | "upsertAliases"
  | "deleteByAliasIds"
  | "deleteByNamedEntityIds"
  | "retrieveAliasPayloads"
  | "scrollAliasIds"
  | "countPoints"
  | "matchQueryMentions"
  | "matchFilterQuery"
>;
