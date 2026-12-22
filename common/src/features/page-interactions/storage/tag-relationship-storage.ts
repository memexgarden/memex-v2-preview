import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import { getUserId } from "../utils/get-user-id";
import { getContentEntitiesByRpc } from "./content-entity-query-storage";

async function upsertTagRelationshipRow(
  db: CommonDataClient,
  params: {
    userId: string;
    contentEntityId: string;
    tagId: string;
  },
): Promise<void> {
  const { data: libraryRow, error: libraryLookupError } = await db
    .from("user_content_entities")
    .select("id")
    .eq("user_id", params.userId)
    .eq("content_id", params.contentEntityId)
    .maybeSingle();

  if (libraryLookupError) {
    throw libraryLookupError;
  }

  const { error: legacyTagError } = await db
    .from("user_content_entity_tags")
    .upsert(
      {
        ...(libraryRow?.id ? { user_library_id: libraryRow.id } : {}),
        user_id: params.userId,
        content_entity_id: params.contentEntityId,
        tag_id: params.tagId,
      },
      {
        onConflict: "user_id,tag_id,content_entity_id",
        ignoreDuplicates: true,
      },
    );

  if (legacyTagError) {
    throw legacyTagError;
  }
}

async function deleteTagRelationshipRow(
  db: CommonDataClient,
  params: {
    userId: string;
    contentEntityId: string;
    tagId: string;
  },
): Promise<void> {
  const { error: legacyTagError } = await db
    .from("user_content_entity_tags")
    .delete()
    .eq("user_id", params.userId)
    .eq("content_entity_id", params.contentEntityId)
    .eq("tag_id", params.tagId);

  if (legacyTagError) {
    throw legacyTagError;
  }
}

export async function addTagRelationship(
  db: CommonDataClient,
  contentEntityId: string,
  tagId: string,
  options: { user_id: string },
): Promise<void> {
  const userId = await getUserId(options);
  if (!isUuidString(contentEntityId)) {
    throw new Error(`Content entity not found for id ${contentEntityId}`);
  }

  await upsertTagRelationshipRow(db, {
    userId,
    contentEntityId,
    tagId,
  });
}

export async function addTagToContentEntity(
  db: CommonDataClient,
  contentEntityId: string,
  tagId: string,
  options: { user_id: string },
): Promise<ContentEntity> {
  const userId = await getUserId(options);
  if (!isUuidString(contentEntityId)) {
    throw new Error(`Content entity not found for id ${contentEntityId}`);
  }

  await upsertTagRelationshipRow(db, {
    userId,
    contentEntityId,
    tagId,
  });

  const entities = await getContentEntitiesByRpc(db, userId, [contentEntityId]);
  return entities[0];
}

export async function addTagToLibraryEntry(
  db: CommonDataClient,
  contentEntityId: string,
  tagId: string,
  options: { user_id: string },
): Promise<ContentEntity> {
  return addTagToContentEntity(db, contentEntityId, tagId, options);
}

export async function removeTagFromContentEntity(
  db: CommonDataClient,
  contentEntityId: string,
  tagId: string,
  options: { user_id: string },
): Promise<ContentEntity> {
  const userId = await getUserId(options);
  if (!isUuidString(contentEntityId)) {
    throw new Error(`Content entity not found for id ${contentEntityId}`);
  }

  await deleteTagRelationshipRow(db, {
    userId,
    contentEntityId,
    tagId,
  });

  const entities = await getContentEntitiesByRpc(db, userId, [contentEntityId]);
  return entities[0];
}

export async function removeTagFromLibraryEntry(
  db: CommonDataClient,
  contentEntityId: string,
  tagId: string,
  options: { user_id: string },
): Promise<ContentEntity> {
  return removeTagFromContentEntity(db, contentEntityId, tagId, options);
}

export async function deleteTagRelationship(
  db: CommonDataClient,
  contentEntityId: string,
  tagId: string,
  options: { user_id: string },
): Promise<void> {
  const userId = await getUserId(options);
  if (!isUuidString(contentEntityId)) return;

  await deleteTagRelationshipRow(db, {
    userId,
    contentEntityId,
    tagId,
  });
}
