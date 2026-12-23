import { Effect } from "effect";
import {
  mapSearchReferenceRows,
  mapHybridSearchRowsToContentEntities,
} from "@app/common/features/core/utils/search/hybrid-search-row-mapping";
import { mapTagRowToEntity } from "@app/common/features/core/utils/content/tag-row-mapping";
import type { SearchResultProjection } from "@app/common/features/search/utils/stream-search";
import type { SearchIncludeNotesOption } from "@app/common/features/cloud-functions/services/types";
import { fetchWithInFilter } from "@app/common/features/core/utils/in-filter";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import {
  isDirectPgSearchAvailable,
  type createDirectSearchQueries,
} from "../utils/pg-direct";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";

/** The caller's RLS also permits tag definitions shared through a view. */
export async function getBrowseTags(
  db: BackendDatabaseClient,
  visibleTagIds: string[],
) {
  return fetchWithInFilter({
    ids: visibleTagIds,
    fetchByIds: async (ids) => {
      const { data, error } = await db
        .from("user_tags")
        .select(
          "id,name,user_id,created_at,updated_at,special_type,tag_type,hidden,external_id,avatar_path",
        )
        .in("id", ids);
      if (error) throw error;
      return data.map(mapTagRowToEntity);
    },
  });
}

/** Only pass root IDs returned by the authenticated page read. */
export async function getBrowseReferences(
  db: BackendDatabaseClient,
  userId: string,
  pageIds: string[],
  includeNotes: SearchIncludeNotesOption | undefined,
  projection: SearchResultProjection,
) {
  const { data, error } = await db.rpc("memex_library_browse_references", {
    p_user_id: userId,
    p_page_ids: pageIds,
    p_include_notes: includeNotes ?? false,
  });
  if (error) throw error;
  const { referencedEntities, referencesByContentEntityId } =
    mapSearchReferenceRows(
      data.map((row) => ({ ...row, entity: { id: row.result_id } })),
      projection,
    );
  const roots = new Set(pageIds);
  return {
    referencedEntities: referencedEntities.filter(
      (entity) => !roots.has(entity.id),
    ),
    referencesByResultId: referencesByContentEntityId,
  };
}

export async function getSocialBacklinks(
  db: BackendDatabaseClient,
  userId: string,
  targets: Map<string, string>,
  projection?: SearchResultProjection,
) {
  const { data, error } = await db.rpc("memex_search_social_backlinks", {
    p_user_id: userId,
    p_target_ids: [...targets.keys()],
  });
  if (error) throw error;
  const mapped = mapSearchReferenceRows(
    data.map((row) => ({ ...row, entity: { id: row.target_id } })),
    projection,
  );
  return {
    referencedEntities: mapped.referencedEntities,
    referencesByContentEntityId: Object.fromEntries(
      Object.entries(mapped.referencesByContentEntityId).map(([id, refs]) => [
        targets.get(id) ?? id,
        refs,
      ]),
    ),
  };
}

export const getRankedPageEntities = Effect.fnUntraced(function* (
  db: BackendDatabaseClient,
  directQueries: ReturnType<typeof createDirectSearchQueries>,
  userId: string,
  ids: string[],
  compact: boolean,
) {
  const contentIds = [...new Set(ids.filter(isUuidString))];
  if (!contentIds.length) return [];
  const args = {
    p_user_id: userId,
    p_entity_ids: contentIds,
    p_content_types: [],
    p_include_selectors: false,
  };
  const loadRows = Effect.suspend(() => {
    if (isDirectPgSearchAvailable()) {
      // Backend and Edge storage both receive the service-role client.
      const load = compact
        ? directQueries.callGetContentEntitiesSearchHydrationDirect
        : directQueries.callGetContentEntitiesDirect;
      return load(args, { role: "service_role" });
    }
    return readPostgrestEffect((signal) =>
      db
        .rpc(
          compact
            ? "get_content_entities_search_hydration"
            : "get_content_entities",
          args,
        )
        .abortSignal(signal),
    ).pipe(Effect.map((data) => data ?? []));
  });
  const [rows, tags] = yield* Effect.all(
    [
      loadRows,
      readPostgrestEffect((signal) =>
        db
          .rpc("get_accessible_content_entity_tags", {
            p_user_id: userId,
            p_content_entity_ids: contentIds,
          })
          .abortSignal(signal),
      ),
    ],
    { concurrency: "unbounded" },
  );
  const byContentId = new Map(tags?.map((row) => [row.content_entity_id, row]));
  // The shared mapper normalizes web, selector and annotation payloads.
  const { results } = mapHybridSearchRowsToContentEntities(
    rows.map(({ payload }) => ({
      payload,
      fts_score: 0,
      vector_score: 0,
      matched_source_content_id: null,
    })),
  );
  const byId = new Map(
    results.map((entity) => {
      const tag = byContentId.get(entity.id);
      return [
        entity.id,
        {
          ...entity,
          tag_ids: tag?.tag_ids ?? [],
          tag_ratings: (tag?.tag_ratings ?? {}) as Record<
            string,
            number | null
          >,
        },
      ];
    }),
  );
  return ids.flatMap((id) => byId.get(id) ?? []);
});
