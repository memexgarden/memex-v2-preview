import { readDatabase } from "@app/common/features/core/storage/storage-read";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { Effect } from "effect";
import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import {
  getNowIso,
  mapTimestamps,
} from "@app/common/features/core/database/database-helpers";
import { assertAuthenticatedUserId } from "@app/common/features/core/database/auth-assertion";
import { toCommonJson } from "@app/common/features/core/utils/content/content-entity-row-normalization";

export async function upsertSelectorRecord(
  db: CommonDataClient,
  params: {
    selectorId: string;
    userId: string | null;
    metadata: Record<string, unknown>;
  },
): Promise<void> {
  const { error } = await db.from("content_entities").upsert({
    id: params.selectorId,
    type: "selector",
    metadata: toCommonJson(params.metadata),
    user_id: params.userId,
    updated_at: getNowIso(),
  });
  if (error) throw error;
}

export function updateSelectorRecord(
  db: CommonDataClient,
  params: {
    selectorId: string;
    metadata: Record<string, unknown>;
    move: boolean;
    targetContentId?: string;
  },
): Effect.Effect<void> {
  return Effect.gen(function* () {
    const { error } = yield* Effect.promise(() =>
      db.rpc("update_owned_selector", {
        p_selector_id: params.selectorId,
        p_metadata: toCommonJson(params.metadata),
        p_move: params.move,
        p_target_id: params.targetContentId,
      }),
    );
    if (error) return yield* Effect.die(error);
  });
}

/** Stores the colour a user gave a shared selector on their own library row. */
export async function setUserSelectorColor(
  db: CommonDataClient,
  params: {
    userId: string;
    selectorId: string;
    color: number;
  },
): Promise<void> {
  const { data, error } = await db
    .from("user_content_entities")
    .update({ highlight_color: params.color })
    .eq("user_id", params.userId)
    .eq("content_id", params.selectorId)
    .select("id");
  if (error) throw error;
  if (!data?.length) {
    throw new Error(
      `Selector ${params.selectorId} is not in the library of user ${params.userId}`,
    );
  }
}

export function selectorToMetadata(
  selector: SelectorEntity,
): Record<string, unknown> {
  const {
    id,
    type,
    target_id,
    user_id,
    created_at,
    updated_at,
    external_id,
    tag_ids,
    reference_content_ids,
    ...rest
  } = selector as SelectorEntity & {
    id: string;
    type: string;
    target_id: string;
    user_id?: string;
    created_at?: number;
    updated_at?: number;
    external_id?: string;
    tag_ids?: string[];
    reference_content_ids?: string[];
  };
  const metadata = { ...rest } as Record<string, unknown>;

  if (typeof metadata.selector_type === "string") {
    metadata.selector_type = normalizeSelectorTypeForStorage(
      metadata.selector_type,
    );
  }

  if (
    metadata.media_index == null &&
    typeof metadata.video_index === "number" &&
    Number.isFinite(metadata.video_index)
  ) {
    metadata.media_index = metadata.video_index;
  }

  delete metadata.chunk_role;
  delete metadata.field_key;
  delete metadata.item_key;
  delete metadata.identity_index;
  delete metadata.video_index;
  delete metadata.auto_generated_chunk;
  delete metadata.parent_content_entity_id;
  delete metadata.parent_content_type;

  return metadata;
}

function normalizeSelectorTypeForStorage(
  selectorType: string,
): SelectorEntity["selector_type"] | string {
  switch (selectorType) {
    case "text-selector":
      return "text_selector";
    case "youtube-range-selector":
      return "media_range";
    case "youtube-screenshot":
      return "video_screenshot";
    case "video_transcript":
    case "transcript-segment":
    case "youtube-segment":
      return "transcript_chunk";
    case "page-segment":
      return "text_chunk";
    case "imageDescription":
      return "image_description";
    default:
      return selectorType;
  }
}

/**
 * The links of a selector to its page. A selector can also have references to
 * other content. Older page links have no relationship type.
 */
const PAGE_LINKS =
  "relationship_type.in.(selector,chunks),relationship_type.is.null";

/**
 * Get selectors for a given external ID, including global canonical selectors and
 * any user-owned selectors for the current user.
 */
export function getGlobalSelectorsForExternalId(
  db: CommonDataClient,
  externalId: string,
  userId: string,
): Promise<SelectorEntity[]> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      assertAuthenticatedUserId(userId);
      const selectorRows = yield* readDatabase(() =>
        db
          .from("content_entities")
          .select("id, user_id, external_id, metadata, created_at, updated_at")
          .eq("type", "selector")
          .eq("external_id", externalId)
          .or(`user_id.is.null,user_id.eq.${userId}`),
      );

      const selectorIds = (selectorRows ?? []).map((selector) => selector.id);
      if (selectorIds.length === 0) {
        return [];
      }

      const relationRows = yield* readDatabase(() =>
        db
          .from("content_entities_relationships")
          .select("source_id, target_id")
          .or(PAGE_LINKS)
          .in("source_id", selectorIds),
      );

      const selectorToTarget = new Map(
        (relationRows ?? []).map((row) => [row.source_id, row.target_id]),
      );

      return (selectorRows ?? [])
        .map((contentEntity) => {
          if (!selectorToTarget.has(contentEntity.id)) {
            return null;
          }
          const metadata =
            (contentEntity.metadata as Record<string, unknown>) || {};
          return {
            id: contentEntity.id,
            type: "selector",
            selector_type: metadata.selector_type,
            target_id: selectorToTarget.get(contentEntity.id),
            user_id: contentEntity.user_id ?? undefined,
            created_at: mapTimestamps(contentEntity).created_at,
            updated_at: mapTimestamps(contentEntity).updated_at,
            ...metadata,
          } as SelectorEntity;
        })
        .filter(
          (selector): selector is SelectorEntity =>
            selector != null && typeof selector.target_id === "string",
        );
    }),
  );
}

export function getSelectorsByEntityIds(
  db: CommonDataClient,
  entityIds: string[],
  userId: string,
  options?: { includeGlobalSelectors?: boolean },
): Promise<Record<string, Record<string, SelectorEntity>>> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      if (entityIds.length === 0) return {};

      const uid = assertAuthenticatedUserId(userId);
      const includeGlobalSelectors = options?.includeGlobalSelectors ?? true;

      const refRows = yield* readDatabase(() =>
        db
          .from("content_entities_relationships")
          .select("source_id, target_id")
          .or(PAGE_LINKS)
          .in("target_id", entityIds),
      );
      if (!refRows?.length) return {};

      const selectorLibraryIds = [...new Set(refRows.map((r) => r.source_id))];
      const selectorQuery = db
        .from("content_entities")
        .select("id, user_id, external_id, metadata, created_at, updated_at")
        .in("id", selectorLibraryIds)
        .eq("type", "selector");

      if (includeGlobalSelectors) {
        selectorQuery.or(`user_id.is.null,user_id.eq.${uid}`);
      } else {
        selectorQuery.eq("user_id", uid);
      }

      const selectorData = yield* readDatabase(() => selectorQuery);

      const selectorToTarget = new Map(
        refRows.map((row) => [row.source_id, row.target_id]),
      );

      const selectorsByEntity: Record<
        string,
        Record<string, SelectorEntity>
      > = {};

      for (const contentEntity of selectorData ?? []) {
        const targetEntityId = selectorToTarget.get(contentEntity.id);
        if (!targetEntityId) continue;

        const metadata =
          (contentEntity.metadata as Record<string, unknown>) || {};
        const entity: SelectorEntity = {
          id: contentEntity.id,
          type: "selector",
          selector_type: metadata.selector_type,
          target_id: targetEntityId,
          user_id: contentEntity.user_id ?? undefined,
          created_at: mapTimestamps(contentEntity).created_at,
          updated_at: mapTimestamps(contentEntity).updated_at,
          ...metadata,
        } as SelectorEntity;

        if (!selectorsByEntity[targetEntityId]) {
          selectorsByEntity[targetEntityId] = {};
        }
        selectorsByEntity[targetEntityId][contentEntity.id] = entity;
      }

      return selectorsByEntity;
    }),
  );
}
