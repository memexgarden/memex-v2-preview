import { Effect } from "effect";
import type { Tables } from "@app/common/features/core/database/database.types";
import {
  mapSearchReferenceRows,
  mapHybridSearchRowsToContentEntities,
} from "@app/common/features/core/utils/search/hybrid-search-row-mapping";
import type { SearchResultProjection } from "@app/common/features/search/utils/stream-search";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import {
  isDirectPgSearchAvailable,
  type createDirectSearchQueries,
} from "../utils/pg-direct";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";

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

export function findLibraryContentId(
  db: BackendDatabaseClient,
  {
    userId,
    types,
    externalId,
  }: {
    userId: string;
    types: Tables<"content_entities">["type"][];
    externalId: string;
  },
): Effect.Effect<string | undefined, unknown> {
  return readPostgrestEffect((signal) =>
    db
      .from("user_content_entities")
      .select("content_entities!inner(id, type, user_id)")
      .eq("user_id", userId)
      .eq("content_entities.external_id", externalId)
      .in("content_entities.type", types)
      .order("created_at", { ascending: false })
      .limit(20)
      .abortSignal(signal),
  ).pipe(
    Effect.map((rows) => {
      const items = rows.map((row) => row.content_entities);
      const item =
        items.find(({ user_id }) => user_id === userId) ??
        items.find(({ type, user_id }) => type !== "web" || !user_id);
      return item?.id;
    }),
  );
}
