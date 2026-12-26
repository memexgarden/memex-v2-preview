import { Effect } from "effect";
import { readDatabase } from "../../core/storage/storage-read";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  CommonDataClient,
  CommonJson,
} from "@app/common/features/core/database/database-client-types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import { mapTimestamps } from "@app/common/features/core/database/database-helpers";
import {
  NormalizeContentEntityOptions,
  asContentEntity,
  normalizeContentEntityForUi,
} from "@app/common/features/core/utils/content/content-entity-row-normalization";
import { getUserId } from "../utils/get-user-id";

export const SHARED_ROOT_CONTENT_TYPES_WITHOUT_USER_ID = new Set([
  "twitter",
  "twitterProfile",
  "instagram",
  "instagramProfile",
  "linkedin",
  "linkedinProfile",
  "linkedinCompany",
  "substackPublication",
  "youtubeChannel",
  "tiktok",
  "rumble",
  "rumbleChannel",
  "reddit",
  "subreddit",
  "facebook",
  "youtube",
  "youtubeShorts",
  "pdf",
  "book",
  "audiobook",
] as const);

/**
 * Row type returned by the get_content_entities RPC function.
 * Returns JSONB payload (ContentEntity shape).
 */
interface GetContentEntitiesRow {
  payload: CommonJson;
}

/**
 * Helper method to fetch content entities using the new get_content_entities RPC.
 * Returns entities as JSONB payloads (already in ContentEntity shape).
 */
export function getContentEntitiesByRpc(
  ...args: Parameters<typeof getContentEntitiesByRpcEffect>
): Promise<ContentEntity[]> {
  return runBoundaryEffect(getContentEntitiesByRpcEffect(...args));
}

export function getContentEntitiesByRpcEffect(
  db: CommonDataClient,
  userId: string,
  entityIds?: string[],
  contentTypes?: string[],
  includeSelectors?: boolean,
  options: NormalizeContentEntityOptions = {},
): Effect.Effect<ContentEntity[]> {
  return Effect.gen(function* () {
    const requestedEntityIds = entityIds ?? [];
    const sanitizedEntityIds = requestedEntityIds.filter((id) =>
      isUuidString(id),
    );

    if (requestedEntityIds.length > 0 && sanitizedEntityIds.length === 0) {
      return [];
    }

    const data = yield* readDatabase(() =>
      db.rpc("get_content_entities", {
        p_user_id: userId,
        p_entity_ids: requestedEntityIds.length > 0 ? sanitizedEntityIds : [],
        p_content_types: contentTypes ?? [],
        p_include_selectors: includeSelectors ?? false,
      }),
    );

    const rows = (data ?? []) as GetContentEntitiesRow[];
    const entities = rows
      .map((row) => asContentEntity(row.payload, options))
      .filter((entity): entity is ContentEntity => entity != null);
    return yield* attachCanonicalTagsEffect(db, userId, entities);
  });
}

export function attachCanonicalTagsToEntities(
  db: CommonDataClient,
  userId: string,
  entities: ContentEntity[],
): Promise<ContentEntity[]> {
  return runBoundaryEffect(attachCanonicalTagsEffect(db, userId, entities));
}

function attachCanonicalTagsEffect(
  db: CommonDataClient,
  userId: string,
  entities: ContentEntity[],
): Effect.Effect<ContentEntity[]> {
  const contentIds = entities.map((entity) => entity.id).filter(isUuidString);
  return getCanonicalTagsForContentIdsEffect(db, userId, contentIds).pipe(
    Effect.map((tagsByContentId) =>
      entities.map((entity) => {
        const contentId = entity.id;
        return {
          ...entity,
          tag_ids: tagsByContentId.get(contentId)?.tagIds ?? [],
          tag_ratings: tagsByContentId.get(contentId)?.tagRatings ?? {},
        } as ContentEntity;
      }),
    ),
  );
}

type CanonicalTagsByContentId = Map<
  string,
  { tagIds: string[]; tagRatings: Record<string, number | null> }
>;

export function getCanonicalTagsForContentIds(
  db: CommonDataClient,
  userId: string,
  contentIds: string[],
  sourceUserIds?: string[],
): Promise<CanonicalTagsByContentId> {
  return runBoundaryEffect(
    getCanonicalTagsForContentIdsEffect(db, userId, contentIds, sourceUserIds),
  );
}

export function getCanonicalTagsForContentIdsEffect(
  db: CommonDataClient,
  userId: string,
  contentIds: string[],
  sourceUserIds?: string[],
): Effect.Effect<CanonicalTagsByContentId> {
  return Effect.gen(function* () {
    const uniqueContentIds = [...new Set(contentIds.filter(isUuidString))];
    if (uniqueContentIds.length === 0) return new Map();
    const normalizedSourceUserIds = [
      ...new Set((sourceUserIds ?? []).filter(isUuidString)),
    ];

    const data = yield* readDatabase(() =>
      db.rpc("get_accessible_content_entity_tags", {
        p_user_id: userId,
        p_content_entity_ids: uniqueContentIds,
        p_source_user_ids:
          normalizedSourceUserIds.length > 0
            ? normalizedSourceUserIds
            : undefined,
      }),
    );

    const tagsByContentId: CanonicalTagsByContentId = new Map();
    for (const row of data ?? []) {
      tagsByContentId.set(row.content_entity_id, {
        tagIds: row.tag_ids,
        tagRatings: row.tag_ratings as Record<string, number | null>,
      });
    }
    return tagsByContentId;
  });
}

export async function filterContentIdsByTags(
  db: CommonDataClient,
  userIds: string[],
  tag_ids: string[],
  _mode: "OR" | "AND",
): Promise<string[]> {
  if (tag_ids.length === 0) return [];
  const normalizedUserIds = [
    ...new Set(userIds.filter((id) => isUuidString(id))),
  ];
  if (normalizedUserIds.length === 0) return [];
  const { data, error } = await db.rpc("get_content_ids_by_tags", {
    p_tag_ids: tag_ids,
    p_user_ids: normalizedUserIds,
    p_match_strategy: _mode,
  });
  if (error) throw error;
  return (data ?? []).map((row) => row.content_id);
}

export function getContentEntitiesByIds(
  db: CommonDataClient,
  contentIds: string[],
  options: {
    user_id: string;
    includeHtml?: boolean;
    includeSelectors?: boolean;
    signal?: AbortSignal;
  },
): Promise<ContentEntity[]> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = getUserId(options);
      if (contentIds.length === 0) {
        return [];
      }

      const entities = yield* getContentEntitiesByRpcEffect(
        db,
        userId,
        contentIds,
        undefined,
        options?.includeSelectors,
        {
          includeHtml: options?.includeHtml,
          includeSelectors: options?.includeSelectors,
        },
      );

      // Maintain original order
      const entityMap = new Map<string, ContentEntity>();
      for (const entity of entities) {
        entityMap.set(entity.id, entity);
      }
      return contentIds
        .map((id) => entityMap.get(id))
        .filter((entity): entity is ContentEntity => entity != null);
    }),
    options,
  );
}

export async function getDirectContentEntitiesByIds(
  db: CommonDataClient,
  contentEntityIds: string[],
  options: {
    user_id: string;
    includeHtml?: boolean;
    includeSelectors?: boolean;
    includeTags?: boolean;
  },
): Promise<ContentEntity[]> {
  const userId = await getUserId(options);
  if (contentEntityIds.length === 0) {
    return [];
  }

  const sanitizedContentEntityIds = [
    ...new Set(contentEntityIds.filter((id) => isUuidString(id))),
  ];
  if (sanitizedContentEntityIds.length === 0) {
    return [];
  }

  const { data, error } = await db
    .from("content_entities")
    .select(
      "id, type, external_id, user_id, metadata, lifecycle_status, created_at, updated_at",
    )
    .in("id", sanitizedContentEntityIds);

  if (error) {
    throw error;
  }

  const accessibleEntities = (data ?? []).filter((row) => {
    if (row.user_id === userId) {
      return true;
    }

    if (
      options?.includeSelectors === true &&
      row.user_id == null &&
      row.type === "selector"
    ) {
      return true;
    }

    return (
      row.user_id == null &&
      SHARED_ROOT_CONTENT_TYPES_WITHOUT_USER_ID.has(
        row.type as
          | "twitter"
          | "twitterProfile"
          | "linkedinCompany"
          | "youtubeChannel"
          | "tiktok"
          | "reddit"
          | "subreddit"
          | "facebook"
          | "youtube"
          | "pdf"
          | "book"
          | "audiobook",
      )
    );
  });

  const entityById = new Map(
    accessibleEntities.map((row) => {
      const timestamps = mapTimestamps(row);
      const entity = normalizeContentEntityForUi(
        {
          ...((row.metadata as Record<string, unknown>) ?? {}),
          status: row.lifecycle_status ?? undefined,
          id: row.id,
          type: row.type,
          external_id: row.external_id,
          user_id: row.user_id,
          created_at: timestamps.created_at,
          updated_at: timestamps.updated_at,
          tag_ids: [],
        } as unknown as ContentEntity,
        {
          includeHtml: options?.includeHtml,
        },
      );

      return [entity.id, entity];
    }),
  );

  const entities = contentEntityIds
    .map((id) => entityById.get(id))
    .filter((entity): entity is ContentEntity => entity != null);

  return options.includeTags === true
    ? attachCanonicalTagsToEntities(db, userId, entities)
    : entities;
}

export async function getNonPrivateContentEntitiesByIds(
  db: CommonDataClient,
  contentEntityIds: string[],
  options: {
    user_id: string;
    includeHtml?: boolean;
  },
): Promise<ContentEntity[]> {
  const userId = await getUserId(options);
  const sanitizedContentEntityIds = [
    ...new Set(contentEntityIds.filter((id) => isUuidString(id))),
  ];
  if (sanitizedContentEntityIds.length === 0) {
    return [];
  }

  const { data, error } = await db.rpc(
    "get_non_private_content_entities_by_ids",
    {
      p_user_id: userId,
      p_entity_ids: sanitizedContentEntityIds,
    },
  );

  if (error) {
    throw error;
  }

  const entityById = new Map(
    ((data ?? []) as GetContentEntitiesRow[])
      .map((row) => asContentEntity(row.payload, options))
      .filter((entity): entity is ContentEntity => entity != null)
      .map((entity) => [entity.id, entity]),
  );

  return contentEntityIds
    .map((id) => entityById.get(id))
    .filter((entity): entity is ContentEntity => entity != null);
}
