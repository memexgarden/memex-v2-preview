import { Effect } from "effect";
import { readDatabase } from "../../core/storage/storage-read";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { SpecialTagType } from "@app/common/features/content-tags/types";
import {
  SPECIAL_TAG_TYPE_TO_NAME,
  getSpecialTagTypeFromTag,
} from "@app/common/features/content-tags/types";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import { getNowIso } from "@app/common/features/core/database/database-helpers";
import { generateUUID } from "../../core/utils/generate-uuid";
import {
  mapTagRowToEntity,
  isUniqueViolationError,
} from "@app/common/features/core/utils/content/tag-row-mapping";
import { getUserId } from "../utils/get-user-id";
import { resolveContentEntityIdForUser } from "./library-entry-lookup-storage";
import { getCanonicalTagsForContentIds } from "./content-entity-query-storage";
import { isUserLibraryProvisioningDelayError } from "./tag-storage";

export async function getSpecialTagByType(
  db: CommonDataClient,
  userId: string,
  specialType: SpecialTagType,
): Promise<TagEntity | undefined> {
  const { data: typedRows, error: typedError } = await db
    .from("user_tags")
    .select("*")
    .eq("user_id", userId)
    .eq("special_type", specialType)
    .order("updated_at", { ascending: false })
    .limit(1);

  if (typedError) {
    throw typedError;
  }

  const typedRow = typedRows?.[0];
  if (typedRow) {
    return mapTagRowToEntity(typedRow);
  }
  return undefined;
}

export async function getOrCreateSpecialTagByType(
  db: CommonDataClient,
  userId: string,
  specialType: SpecialTagType,
): Promise<TagEntity> {
  const canonicalName = SPECIAL_TAG_TYPE_TO_NAME[specialType];
  const existing = await getSpecialTagByType(db, userId, specialType);

  if (existing) {
    if (
      existing.special_type !== specialType ||
      existing.name !== canonicalName
    ) {
      const { data: updatedRows, error: updateError } = await db
        .from("user_tags")
        .update({
          special_type: specialType,
          name: canonicalName,
          updated_at: getNowIso(),
        })
        .eq("id", existing.id)
        .eq("user_id", userId)
        .select("*")
        .limit(1);

      if (updateError) {
        throw updateError;
      }

      const updatedRow = updatedRows?.[0];
      return updatedRow ? mapTagRowToEntity(updatedRow) : existing;
    }
    return existing;
  }

  const candidateId = generateUUID();
  const insertPayload = {
    id: candidateId,
    user_id: userId,
    type: "tag",
    name: canonicalName,
    special_type: specialType,
    created_at: getNowIso(),
    updated_at: getNowIso(),
  };

  for (let attempt = 0; attempt < 50; attempt += 1) {
    const { data: insertedRows, error: insertError } = await db
      .from("user_tags")
      .insert(insertPayload)
      .select("*")
      .limit(1);

    if (!insertError) {
      const inserted = insertedRows?.[0];
      if (!inserted) {
        throw new Error(
          `Failed to create special tag for type "${specialType}"`,
        );
      }
      return mapTagRowToEntity(inserted);
    }

    if (isUniqueViolationError(insertError)) {
      const raced = await getSpecialTagByType(db, userId, specialType);
      if (raced) {
        return raced;
      }
    }

    if (!isUserLibraryProvisioningDelayError(insertError) || attempt === 49) {
      throw insertError;
    }

    await new Promise<void>((resolve) => {
      setTimeout(resolve, 200);
    });
  }

  throw new Error(`Failed to create special tag for type "${specialType}"`);
}

export async function getSpecialTagTypeMapByIds(
  db: CommonDataClient,
  userId: string,
  tagIds: string[],
): Promise<Record<string, SpecialTagType>> {
  if (tagIds.length === 0) {
    return {};
  }
  const tags = await getTagEntities(db, tagIds, { user_id: userId });
  return tags.reduce<Record<string, SpecialTagType>>((acc, tag) => {
    const specialType = getSpecialTagTypeFromTag(tag);
    if (specialType) {
      acc[tag.id] = specialType;
    }
    return acc;
  }, {});
}

export function getTagEntities(
  db: CommonDataClient,
  tag_ids: string[],
  options: { user_id: string; signal?: AbortSignal },
): Promise<TagEntity[]> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = getUserId(options);
      if (tag_ids.length === 0) {
        return [];
      }
      const invalidTagIds = tag_ids.filter((tagId) => !isUuidString(tagId));
      if (invalidTagIds.length > 0) {
        const invalidTagIdsMessage = `getTagEntities expected UUID tag IDs, received invalid values: ${invalidTagIds.join(", ")}`;
        const nodeEnv = (
          globalThis as {
            process?: { env?: { NODE_ENV?: string } };
          }
        ).process?.env?.NODE_ENV;
        if (nodeEnv !== "production") {
          throw new Error(invalidTagIdsMessage);
        }
        console.warn(invalidTagIdsMessage);
      }

      const validTagIds = [...new Set(tag_ids.filter(isUuidString))];
      if (validTagIds.length === 0) {
        return [];
      }

      const data = yield* readDatabase(() =>
        db
          .from("user_tags")
          .select("*")
          .or(`user_id.eq.${userId},user_id.is.null`)
          .in("id", validTagIds),
      ).pipe(Effect.catchDefect(() => Effect.succeed(null)));
      return (data ?? []).map((row) => mapTagRowToEntity(row));
    }),
    options,
  );
}

export async function getTagIdsByName(
  db: CommonDataClient,
  userId: string,
  tagNames: string[],
): Promise<{ id: string; name: string }[]> {
  if (tagNames.length === 0) return [];
  const { data, error } = await db
    .from("user_tags")
    .select("id, name")
    .or(`user_id.eq.${userId},user_id.is.null`)
    .is("tag_type", null)
    .in("name", tagNames);
  if (error) throw error;
  return data || [];
}

export function getAllTagsSortedByLastUsed(
  db: CommonDataClient,
  params: {
    recentlyUsedTagIds: string[];
  },
  options: { user_id: string; signal?: AbortSignal },
): Promise<TagEntity[]> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = getUserId(options);
      const data = yield* readDatabase(() =>
        db
          .from("user_tags")
          .select("*")
          .or(`user_id.eq.${userId},user_id.is.null`)
          .is("tag_type", null)
          .order("created_at", { ascending: false }),
      );
      const tags = (data ?? []).map((row) => mapTagRowToEntity(row));

      const lastUsedTags = params.recentlyUsedTagIds;
      if (lastUsedTags.length === 0) {
        return tags;
      }

      const tagMap = new Map(tags.map((tag) => [tag.id, tag]));
      const prioritizedTags: TagEntity[] = [];

      for (const tagId of lastUsedTags) {
        const tag = tagMap.get(tagId);
        if (tag) {
          prioritizedTags.push(tag);
          tagMap.delete(tagId);
        }
      }

      const remainingTags = tags.filter((tag) => tagMap.has(tag.id));

      return [...prioritizedTags, ...remainingTags];
    }),
    options,
  );
}

export function getAllTagEntities(
  db: CommonDataClient,
  options: {
    user_id: string;
    signal?: AbortSignal;
  },
): Promise<TagEntity[]> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = getUserId(options);
      const data = yield* readDatabase(() =>
        db
          .from("user_tags")
          .select("*")
          .or(`user_id.eq.${userId},user_id.is.null`)
          .order("created_at", { ascending: false }),
      );
      return (data ?? []).map((row) => mapTagRowToEntity(row));
    }),
    options,
  );
}

export async function getPageTagsByLibraryId(
  db: CommonDataClient,
  libraryId: string,
  userId: string,
): Promise<string[]> {
  const contentId = await resolveContentEntityIdForUser(db, {
    userId,
    idOrContentId: libraryId,
  });
  if (!contentId) return [];

  const tagsByContentId = await getCanonicalTagsForContentIds(db, userId, [
    contentId,
  ]);
  return tagsByContentId.get(contentId)?.tagIds ?? [];
}
