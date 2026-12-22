import { normalizeNamedEntityText } from "@app/common/features/named-entities/types";
import {
  buildPgTrgmSparseVector,
  computePgTrgmSimilarity,
} from "./pg-trigram-similarity";

const NAMED_ENTITY_TRGM_THRESHOLD = 0.45;

// For binary trigram sets, Jaccard J >= 0.45 implies Cosine C >= 2J / (1 + J) = 0.90 / 1.45 ~= 0.6207.
// Qdrant applies a 0.60 cosine threshold and a result limit. TypeScript
// applies the Jaccard threshold to the candidates Qdrant returns.
const QDRANT_TRGM_COSINE_PREFILTER = 0.6;
export const MAX_ENTITY_FILTER_CHUNK_SIZE = 5_000;
const DEFAULT_MENTION_QUERY_LIMIT = 64;
const DEFAULT_FILTER_QUERY_LIMIT = 500;

export interface QdrantNamedEntityMentionInput {
  key: string;
  text: string;
  kind?: string | null;
}

export interface QdrantNamedEntityCandidateMatch {
  mentionKey: string;
  namedEntityId: string;
  matchedAlias: string;
  matchMethod: "exact" | "prefix" | "fuzzy";
  similarity: number;
}

export interface QdrantAliasPointPayload {
  named_entity_id: string;
  alias: string;
  normalized_alias: string;
  alias_text: string;
  kind: string;
  extraction_certainty: string;
  is_primary: boolean;
}

export interface QdrantQueryPoint {
  id: string;
  score?: number;
  payload?: QdrantAliasPointPayload;
}

export interface QdrantQueryBatchResult {
  points?: QdrantQueryPoint[];
}

interface NormalizedMention {
  key: string;
  normalized: string;
  kindHint: string | null;
}

interface MentionSearchPlan {
  mentions: NormalizedMention[];
  searches: Array<Record<string, unknown>>;
  searchMeta: Array<{
    mentionIndex: number;
    mode: "exact_or_prefix" | "fuzzy";
  }>;
}

interface FilterSearchPlan {
  normalizedQuery: string;
  searches: Array<Record<string, unknown>>;
  searchModes: Array<"prefix" | "fuzzy">;
}

export function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/** Builds the searches for query mentions, or null when nothing can match. */
export function planMentionSearches(params: {
  mentions: QdrantNamedEntityMentionInput[];
  permittedEntityIds: string[];
}): MentionSearchPlan | null {
  const permittedIds = [...new Set(params.permittedEntityIds.filter(Boolean))];
  if (permittedIds.length === 0 || params.mentions.length === 0) {
    return null;
  }

  const normalizedMentions = params.mentions
    .map((mention) => ({
      key: mention.key,
      normalized: normalizeNamedEntityText(mention.text),
      kindHint: mention.kind?.trim() || null,
    }))
    .filter((mention) => mention.key && mention.normalized.length > 0);

  if (normalizedMentions.length === 0) {
    return null;
  }

  const entityChunks = chunkArray(permittedIds, MAX_ENTITY_FILTER_CHUNK_SIZE);

  const searches: Array<Record<string, unknown>> = [];
  const searchMeta: Array<{
    mentionIndex: number;
    mode: "exact_or_prefix" | "fuzzy";
  }> = [];

  for (let mIdx = 0; mIdx < normalizedMentions.length; mIdx += 1) {
    const mention = normalizedMentions[mIdx]!;
    for (const entityChunk of entityChunks) {
      const baseMust: Array<Record<string, unknown>> = [
        {
          key: "named_entity_id",
          match: { any: entityChunk },
        },
        {
          key: "extraction_certainty",
          match: { except: ["unlikely"] },
        },
      ];
      if (mention.kindHint && mention.kindHint !== "other") {
        baseMust.push({
          key: "kind",
          match: { value: mention.kindHint },
        });
      }

      const shouldConditions: Array<Record<string, unknown>> = [
        {
          key: "normalized_alias",
          match: { value: mention.normalized },
        },
      ];
      if (mention.normalized.length >= 3) {
        shouldConditions.push({
          key: "alias_text",
          match: { text: mention.normalized },
        });
      }
      searches.push({
        filter: {
          must: [...baseMust, { should: shouldConditions }],
        },
        limit: DEFAULT_MENTION_QUERY_LIMIT,
        with_payload: true,
      });
      searchMeta.push({
        mentionIndex: mIdx,
        mode: "exact_or_prefix",
      });

      // Fuzzy pg_trgm-equivalent match (length >= 4, similarity >= 0.45)
      if (mention.normalized.length >= 4) {
        const trigrams = buildPgTrgmSparseVector(mention.normalized);
        if (trigrams.indices.length > 0) {
          searches.push({
            query: trigrams,
            using: "trigrams",
            filter: { must: baseMust },
            score_threshold: QDRANT_TRGM_COSINE_PREFILTER,
            limit: DEFAULT_MENTION_QUERY_LIMIT,
            with_payload: true,
          });
          searchMeta.push({
            mentionIndex: mIdx,
            mode: "fuzzy",
          });
        }
      }
    }
  }

  return { mentions: normalizedMentions, searches, searchMeta };
}

/** Keeps the best match of each entity and ranks the matches of each mention. */
export function rankMentionMatches(params: {
  plan: MentionSearchPlan;
  results: QdrantQueryBatchResult[];
  maxCandidatesPerMention: number;
}): QdrantNamedEntityCandidateMatch[] {
  const { plan, results } = params;
  const byMention = new Map<
    string,
    Map<string, QdrantNamedEntityCandidateMatch>
  >();

  for (let i = 0; i < results.length; i += 1) {
    const meta = plan.searchMeta[i]!;
    const mention = plan.mentions[meta.mentionIndex]!;
    const points = results[i]?.points ?? [];

    let entityMap = byMention.get(mention.key);
    if (!entityMap) {
      entityMap = new Map();
      byMention.set(mention.key, entityMap);
    }

    for (const point of points) {
      const payload = point.payload;
      if (
        !payload?.named_entity_id ||
        !payload.normalized_alias ||
        !payload.alias
      ) {
        continue;
      }
      const normAlias = payload.normalized_alias;
      let matchMethod: "exact" | "prefix" | "fuzzy" | null = null;
      const similarity = computePgTrgmSimilarity(normAlias, mention.normalized);

      if (normAlias === mention.normalized) {
        matchMethod = "exact";
      } else if (
        mention.normalized.length >= 3 &&
        normAlias.startsWith(mention.normalized)
      ) {
        matchMethod = "prefix";
      } else if (
        mention.normalized.length >= 4 &&
        similarity >= NAMED_ENTITY_TRGM_THRESHOLD
      ) {
        matchMethod = "fuzzy";
      }

      if (!matchMethod) {
        continue;
      }

      const candidate: QdrantNamedEntityCandidateMatch = {
        mentionKey: mention.key,
        namedEntityId: payload.named_entity_id,
        matchedAlias: payload.alias,
        matchMethod,
        similarity,
      };
      const existing = entityMap.get(payload.named_entity_id);
      if (!existing || compareCandidatePreference(candidate, existing) < 0) {
        entityMap.set(payload.named_entity_id, candidate);
      }
    }
  }

  const output: QdrantNamedEntityCandidateMatch[] = [];
  for (const [, entityMap] of byMention) {
    const ranked = [...entityMap.values()]
      .sort(compareCandidatePreference)
      .slice(0, params.maxCandidatesPerMention);
    output.push(...ranked);
  }
  return output;
}

/** Builds the searches for a filter query, or null when nothing can match. */
export function planFilterSearches(params: {
  query: string;
  permittedEntityIds: string[];
  limit?: number;
}): FilterSearchPlan | null {
  const normalizedQuery = normalizeNamedEntityText(params.query);
  const permittedIds = [...new Set(params.permittedEntityIds.filter(Boolean))];
  if (!normalizedQuery || permittedIds.length === 0) {
    return null;
  }

  const limit = Math.min(
    DEFAULT_FILTER_QUERY_LIMIT,
    Math.max(50, params.limit ?? DEFAULT_FILTER_QUERY_LIMIT),
  );
  const entityChunks = chunkArray(permittedIds, MAX_ENTITY_FILTER_CHUNK_SIZE);

  const searches: Array<Record<string, unknown>> = [];
  const searchModes: Array<"prefix" | "fuzzy"> = [];

  for (const entityChunk of entityChunks) {
    const baseMust: Array<Record<string, unknown>> = [
      {
        key: "named_entity_id",
        match: { any: entityChunk },
      },
      {
        key: "extraction_certainty",
        match: { except: ["unlikely"] },
      },
    ];

    // Exact + multi-token AND-prefix match (replaces Postgres `LIKE` + `to_tsvector('simple')`)
    searches.push({
      filter: {
        must: [
          ...baseMust,
          {
            should: [
              {
                key: "normalized_alias",
                match: { value: normalizedQuery },
              },
              {
                key: "alias_text",
                match: { text: normalizedQuery },
              },
            ],
          },
        ],
      },
      limit,
      with_payload: true,
    });
    searchModes.push("prefix");

    // Typo-tolerant trigram search (length >= 4, exact pg_trgm similarity >= 0.45)
    if (normalizedQuery.length >= 4) {
      const trigrams = buildPgTrgmSparseVector(normalizedQuery);
      if (trigrams.indices.length > 0) {
        searches.push({
          query: trigrams,
          using: "trigrams",
          filter: { must: baseMust },
          score_threshold: QDRANT_TRGM_COSINE_PREFILTER,
          limit,
          with_payload: true,
        });
        searchModes.push("fuzzy");
      }
    }
  }

  return { normalizedQuery, searches, searchModes };
}

/** Keeps each prefix match and each fuzzy match that is similar enough. */
export function selectFilterMatches(params: {
  plan: FilterSearchPlan;
  results: QdrantQueryBatchResult[];
}): string[] {
  const { plan, results } = params;
  const matchedIds = new Set<string>();

  for (let i = 0; i < results.length; i += 1) {
    const mode = plan.searchModes[i]!;
    const points = results[i]?.points ?? [];
    for (const point of points) {
      const payload = point.payload;
      if (!payload?.named_entity_id || !payload.normalized_alias) {
        continue;
      }
      if (mode === "prefix") {
        matchedIds.add(payload.named_entity_id);
      } else {
        const similarity = computePgTrgmSimilarity(
          payload.normalized_alias,
          plan.normalizedQuery,
        );
        if (similarity >= NAMED_ENTITY_TRGM_THRESHOLD) {
          matchedIds.add(payload.named_entity_id);
        }
      }
    }
  }

  return [...matchedIds];
}

function matchMethodOrder(method: "exact" | "prefix" | "fuzzy"): number {
  if (method === "exact") return 0;
  if (method === "prefix") return 1;
  return 2;
}

function compareCandidatePreference(
  a: QdrantNamedEntityCandidateMatch,
  b: QdrantNamedEntityCandidateMatch,
): number {
  const orderDiff =
    matchMethodOrder(a.matchMethod) - matchMethodOrder(b.matchMethod);
  if (orderDiff !== 0) return orderDiff;
  if (b.similarity !== a.similarity) return b.similarity - a.similarity;
  return a.matchedAlias.localeCompare(b.matchedAlias);
}
