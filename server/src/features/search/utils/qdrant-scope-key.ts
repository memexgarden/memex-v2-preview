import { normalizeStringArray, record } from "./search-retrieval-helpers";

function stableJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableJsonValue);
  }
  if (value != null && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        sorted[key] = stableJsonValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

function normalizeOptionalString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Canonical key for every filter/authorization parameter consumed by
 * `qdrant_search_content_scope_v1`. A speculative scope may only be reused when
 * this key matches the final retrieval payload verbatim.
 */
export function buildQdrantSearchScopeKey(
  payload: Record<string, unknown>,
): string {
  const rankingConfig = record(payload.p_ranking_config);
  const namedEntityRetrieval = record(rankingConfig.namedEntityRetrieval);
  const namedEntityEntities = Array.isArray(namedEntityRetrieval.entities)
    ? namedEntityRetrieval.entities
    : [];

  return JSON.stringify(
    stableJsonValue({
      p_user_id: normalizeOptionalString(payload.p_user_id),
      p_view_ids: normalizeStringArray(payload.p_view_ids),
      p_include_user_library:
        typeof payload.p_include_user_library === "boolean"
          ? payload.p_include_user_library
          : null,
      p_scope_expression: payload.p_scope_expression ?? null,
      p_tag_ids: normalizeStringArray(payload.p_tag_ids),
      p_tag_match_strategy:
        typeof payload.p_tag_match_strategy === "string"
          ? payload.p_tag_match_strategy
          : "AND",
      p_content_types: normalizeStringArray(payload.p_content_types),
      p_content_entity_ids: normalizeStringArray(payload.p_content_entity_ids),
      p_time_start: normalizeOptionalString(payload.p_time_start),
      p_time_end: normalizeOptionalString(payload.p_time_end),
      p_date_basis:
        typeof payload.p_date_basis === "string"
          ? payload.p_date_basis
          : "saved",
      mediaIntent: rankingConfig.mediaIntent ?? null,
      siteDomains: normalizeStringArray(rankingConfig.siteDomains),
      contentEntityIdsOnly: rankingConfig.contentEntityIdsOnly === true,
      namedEntityEntities,
    }),
  );
}
