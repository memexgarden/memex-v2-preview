import type { BackendDatabaseClient } from "~/features/core/database/database";
import { withReadSignal } from "~/features/core/storage/backend-read-query";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import { getSpecialTagTypeFromTag } from "@app/common/features/content-tags/types";

export async function getContentEntityExternalId(
  db: BackendDatabaseClient,
  contentId: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const { data, error } = await withReadSignal(
    db.from("content_entities").select("external_id").eq("id", contentId),
    signal,
  ).maybeSingle();

  if (error) {
    throw error;
  }

  return data?.external_id?.trim() || null;
}

export async function getShareableContentEntityById(
  db: BackendDatabaseClient,
  params: {
    ownerUserId: string;
    contentEntityId: string;
  },
  signal?: AbortSignal,
): Promise<{
  id: string;
  content_type: string;
  external_id: string | null;
} | null> {
  const { data: contentEntity, error: contentEntityError } =
    await withReadSignal(
      db
        .from("content_entities")
        .select("id, type, external_id, user_id")
        .eq("id", params.contentEntityId),
      signal,
    ).maybeSingle();

  if (contentEntityError) {
    throw contentEntityError;
  }

  if (!contentEntity) {
    return null;
  }

  if (
    contentEntity.user_id != null &&
    contentEntity.user_id !== params.ownerUserId
  ) {
    return null;
  }

  return {
    id: contentEntity.id,
    content_type: contentEntity.type,
    external_id: contentEntity.external_id ?? null,
  };
}

export async function getUserLibraryEntryIdForContentId(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityId: string;
  },
  signal?: AbortSignal,
): Promise<string | null> {
  const { data, error } = await withReadSignal(
    db
      .from("user_content_entities")
      .select("id")
      .eq("user_id", params.userId)
      .eq("content_id", params.contentEntityId),
    signal,
  ).maybeSingle();

  if (error) {
    throw error;
  }

  return data?.id ?? null;
}

export async function getPublicAnnotationById(
  db: BackendDatabaseClient,
  contentEntityId: string,
  signal?: AbortSignal,
): Promise<{
  id: string;
  content_type: "annotation";
  owner_user_id: string;
} | null> {
  const { data, error } = await withReadSignal(
    db
      .from("content_entities")
      .select("id, type, user_id, metadata")
      .eq("id", contentEntityId),
    signal,
  ).maybeSingle();

  if (error) {
    throw error;
  }

  const metadata =
    data?.metadata != null &&
    typeof data.metadata === "object" &&
    !Array.isArray(data.metadata)
      ? (data.metadata as Record<string, unknown>)
      : null;

  if (
    !data ||
    data.type !== "annotation" ||
    metadata?.private === true ||
    !data.user_id
  ) {
    return null;
  }

  return {
    id: data.id,
    content_type: "annotation",
    owner_user_id: data.user_id,
  };
}

export async function getContentEntityReferenceContentIds(
  db: BackendDatabaseClient,
  params: {
    contentEntityId: string;
  },
  signal?: AbortSignal,
): Promise<string[]> {
  const { data: relationshipRows, error: relationshipError } =
    await withReadSignal(
      db
        .from("content_entities_relationships")
        .select("target_id")
        .eq("source_id", params.contentEntityId),
      signal,
    );

  if (relationshipError) {
    throw relationshipError;
  }

  const targetIds = Array.from(
    new Set(
      (relationshipRows ?? [])
        .map((row) => row.target_id)
        .filter((value): value is string => value.length > 0),
    ),
  );
  const privateAnnotationIds = new Set(
    await listPrivateAnnotationIds(db, targetIds, signal),
  );

  return targetIds.filter((id) => !privateAnnotationIds.has(id));
}

export async function listPrivateAnnotationIds(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
  signal?: AbortSignal,
): Promise<string[]> {
  if (!contentEntityIds.length) {
    return [];
  }

  const { data, error } = await withReadSignal(
    db
      .from("content_entities")
      .select("id")
      .in("id", contentEntityIds)
      .eq("type", "annotation")
      .eq("metadata->>private", "true"),
    signal,
  );

  if (error) {
    throw error;
  }

  return (data ?? []).map((row) => row.id);
}

export async function getOwnerTagEntitiesByIds(
  db: BackendDatabaseClient,
  params: {
    ownerUserId: string;
    tagIds: string[];
  },
): Promise<TagEntity[]> {
  if (params.tagIds.length === 0) {
    return [];
  }

  const { data, error } = await db
    .from("user_tags")
    .select("*")
    .eq("user_id", params.ownerUserId)
    .in("id", params.tagIds);

  if (error) {
    throw error;
  }

  return data.map((row) => {
    const specialType = getSpecialTagTypeFromTag({
      id: row.id,
      name: row.name,
      special_type: row.special_type,
    });

    return {
      id: row.id,
      name: row.name,
      created_at: new Date(row.created_at).getTime(),
      updated_at: new Date(row.updated_at).getTime(),
      special_type: specialType,
      hidden: row.hidden,
    };
  });
}
