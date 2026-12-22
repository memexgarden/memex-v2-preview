import type { QdrantSearchStorage } from "../storage/qdrant-search-storage";
import type { QdrantSearchHit } from "./qdrant-search-types";
import { normalizeStringArray, record } from "./search-retrieval-helpers";
import {
  computeStrictNamedEntityChunkRequirements,
  type StrictNamedEntityAnchorGroupInput,
  type StrictNamedEntityChunkRequirement,
} from "./strict-named-entity-filter";

/** Whether the query names a person or a thing that the ranking must use. */
export function hasActiveNamedEntities(
  ranking: Record<string, unknown>,
): boolean {
  const namedEntityEntities = Array.isArray(
    record(ranking.namedEntityRetrieval).entities,
  )
    ? (record(ranking.namedEntityRetrieval).entities as unknown[])
    : [];
  return namedEntityEntities.some((item) => {
    const entry = record(item);
    const role = entry.role;
    const confidence = Number(entry.confidence);
    return (
      (role === "subject" || role === "reference") &&
      Number.isFinite(confidence) &&
      confidence > 0
    );
  });
}

/**
 * The words that each chunk about a named entity must still have, when all
 * words of the query are necessary.
 */
export function resolveNamedEntityChunkRequirements(params: {
  qdrant: Pick<QdrantSearchStorage, "queryBatch">;
  text: string;
  matchMode: string;
  payload: Record<string, unknown>;
  ranking: Record<string, unknown>;
  namedEntityContentIds: string[];
  dense: QdrantSearchHit[];
  signal?: AbortSignal;
}): Promise<StrictNamedEntityChunkRequirement[]> {
  const { qdrant, matchMode, payload, ranking, dense, signal } = params;
  const namedEntityContentIdSet = new Set(params.namedEntityContentIds);
  const namedEntityCandidateChunkIds = dense
    .filter((hit) => namedEntityContentIdSet.has(hit.payload.content_id))
    .map((hit) => hit.id);
  const rawAnchorGroups =
    Array.isArray(payload.p_anchor_groups) && payload.p_anchor_groups.length > 0
      ? payload.p_anchor_groups
      : record(ranking.strictIntent).anchorGroups;
  const strictAnchorGroups: StrictNamedEntityAnchorGroupInput[] = Array.isArray(
    rawAnchorGroups,
  )
    ? rawAnchorGroups.flatMap((group) => {
        const entry = record(group);
        const key = typeof entry.key === "string" ? entry.key.trim() : "";
        if (!key) return [];
        return [
          {
            key,
            exactTerms: normalizeStringArray(entry.exact_terms),
          },
        ];
      })
    : [];
  return computeStrictNamedEntityChunkRequirements({
    qdrant,
    queryText: params.text,
    matchMode,
    candidateChunkIds: namedEntityCandidateChunkIds,
    anchorGroups: strictAnchorGroups,
    signal,
  });
}
