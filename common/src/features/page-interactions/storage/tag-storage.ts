import {
  readDatabase,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { TagType } from "@app/common/features/content-tags/types";
import type { CreateResult } from "@app/common/features/core/database/types";
import type {
  CommonDatabase,
  CommonDataClient,
} from "@app/common/features/core/database/database-client-types";
import { getNowIso } from "@app/common/features/core/database/database-helpers";
import {
  mapTagRowToEntity,
  isUniqueViolationError,
  normalizeOrdinaryTagName,
  getOrdinaryTagLookupKey,
} from "@app/common/features/core/utils/content/tag-row-mapping";

export function isUserLibraryProvisioningDelayError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const message = String(
    (error as { message?: unknown }).message ?? "",
  ).toLowerCase();

  return (
    message.includes("user_content_entities_user_id_fkey") ||
    message.includes("user_profiles_id_fkey") ||
    message.includes("user_tags_user_id_fkey") ||
    message.includes("user_content_entity_references_user_id_fkey") ||
    message.includes('is not present in table "users"')
  );
}

function getOrdinaryTagNameConflictMessage(name: string): string {
  return `Tag name already exists for this user: ${normalizeOrdinaryTagName(name)}`;
}

async function getOrdinaryTagsForUser(
  db: CommonDataClient,
  userId: string,
  read?: StorageReadOptions,
): Promise<TagEntity[]> {
  const data = await readDatabase(read, () =>
    db
      .from("user_tags")
      .select("*")
      .eq("user_id", userId)
      .eq("type", "tag")
      .is("special_type", null)
      .is("tag_type", null),
  );

  return (data ?? []).map((row) => mapTagRowToEntity(row));
}

export async function findOrdinaryTagByName(
  db: CommonDataClient,
  userId: string,
  name: string,
  options?: { excludeId?: string },
  read?: StorageReadOptions,
): Promise<TagEntity | undefined> {
  read?.signal?.throwIfAborted();
  const lookupKey = getOrdinaryTagLookupKey(name);
  if (!lookupKey.length) {
    return undefined;
  }

  const ordinaryTags = await getOrdinaryTagsForUser(db, userId, read);
  return ordinaryTags.find(
    (tag) =>
      tag.id !== options?.excludeId &&
      getOrdinaryTagLookupKey(tag.name) === lookupKey,
  );
}

export async function findOrdinaryTagsByNames(
  db: CommonDataClient,
  userId: string,
  names: string[],
  read?: StorageReadOptions,
): Promise<Map<string, TagEntity>> {
  read?.signal?.throwIfAborted();
  const lookupKeys = new Set(
    names
      .map((name) => getOrdinaryTagLookupKey(name))
      .filter((name) => name.length > 0),
  );
  if (lookupKeys.size === 0) {
    return new Map();
  }

  const ordinaryTags = await getOrdinaryTagsForUser(db, userId, read);
  const resolved = new Map<string, TagEntity>();
  for (const tag of ordinaryTags) {
    const lookupKey = getOrdinaryTagLookupKey(tag.name);
    if (!lookupKeys.has(lookupKey) || resolved.has(lookupKey)) {
      continue;
    }
    resolved.set(lookupKey, tag);
  }
  return resolved;
}

export async function createTagEntity(
  db: CommonDataClient,
  data: TagEntity,
  userId: string,
): Promise<CreateResult> {
  if (data.special_type == null && data.tag_type == null) {
    const normalizedName = normalizeOrdinaryTagName(data.name);
    if (!normalizedName.length) {
      throw new Error("Tag name is required");
    }

    const existing = await findOrdinaryTagByName(db, userId, normalizedName);
    if (existing) {
      return { id: existing.id };
    }

    data = {
      ...data,
      name: normalizedName,
    };
  }

  for (let attempt = 0; attempt < 50; attempt += 1) {
    const { error } = await db.from("user_tags").upsert({
      id: data.id,
      user_id: userId,
      type: "tag",
      name: data.name,
      special_type: data.special_type,
      tag_type: data.tag_type,
      hidden: data.hidden,
      external_id: data.external_id,
      avatar_path: data.avatar_path,
    });
    if (!error) {
      return { id: data.id };
    }
    if (!isUserLibraryProvisioningDelayError(error) || attempt === 49) {
      throw error;
    }

    await new Promise<void>((resolve) => {
      setTimeout(resolve, 200);
    });
  }

  return { id: data.id };
}

export async function upsertExternalTagEntity(
  db: CommonDataClient,
  data: {
    id: string;
    name: string;
    tag_type: TagType;
    external_id: string;
    avatar_path?: string;
  },
  userId: string,
): Promise<TagEntity> {
  const normalizedName = normalizeOrdinaryTagName(data.name);
  if (!normalizedName.length) {
    throw new Error("Tag name is required");
  }
  const externalId = data.external_id.trim();
  if (!externalId.length) {
    throw new Error("External id is required");
  }

  const { data: existingRows, error: lookupError } = await db
    .from("user_tags")
    .select("*")
    .eq("user_id", userId)
    .eq("tag_type", data.tag_type)
    .eq("external_id", externalId)
    .limit(1);

  if (lookupError) {
    throw lookupError;
  }

  const existingRow = existingRows?.[0];
  if (existingRow) {
    const updatePayload: CommonDatabase["public"]["Tables"]["user_tags"]["Update"] =
      {
        name: normalizedName,
        updated_at: getNowIso(),
      };
    if (data.avatar_path !== undefined) {
      updatePayload.avatar_path = data.avatar_path;
    }

    const { data: updatedRows, error: updateError } = await db
      .from("user_tags")
      .update(updatePayload)
      .eq("id", existingRow.id)
      .eq("user_id", userId)
      .select("*")
      .limit(1);

    if (updateError) {
      throw updateError;
    }

    return mapTagRowToEntity(updatedRows?.[0] ?? existingRow);
  }

  const insertPayload = {
    id: data.id,
    user_id: userId,
    name: normalizedName,
    tag_type: data.tag_type,
    external_id: externalId,
    avatar_path: data.avatar_path,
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
        throw new Error("Failed to create protected tag");
      }
      return mapTagRowToEntity(inserted);
    }

    if (isUniqueViolationError(insertError)) {
      const { data: racedRows, error: racedError } = await db
        .from("user_tags")
        .select("*")
        .eq("user_id", userId)
        .eq("tag_type", data.tag_type)
        .eq("external_id", externalId)
        .limit(1);
      if (racedError) {
        throw racedError;
      }
      const raced = racedRows?.[0];
      if (raced) {
        return mapTagRowToEntity(raced);
      }
    }

    if (!isUserLibraryProvisioningDelayError(insertError) || attempt === 49) {
      throw insertError;
    }

    await new Promise<void>((resolve) => {
      setTimeout(resolve, 200);
    });
  }

  throw new Error("Failed to create protected tag");
}

export async function deleteTagEntity(
  db: CommonDataClient,
  id: string,
  userId: string,
): Promise<void> {
  const { data: existingTag, error: existingTagError } = await db
    .from("user_tags")
    .select("name,tag_type")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();

  if (existingTagError) {
    throw existingTagError;
  }
  if (existingTag?.tag_type != null) {
    throw new Error("Protected tags cannot be deleted.");
  }

  const { error } = await db
    .from("user_tags")
    .delete()
    .eq("id", id)
    .eq("user_id", userId);

  if (error) {
    throw error;
  }
}

export async function updateTagEntity(
  db: CommonDataClient,
  id: string,
  updates: Partial<Omit<TagEntity, "id" | "created_at">>,
  userId: string,
  now?: number,
): Promise<void> {
  let nextName = updates.name;
  let nextSpecialType = updates.special_type;
  let nextType = updates.tag_type;
  let nextExternalId = updates.external_id;
  let nextAvatarPath = updates.avatar_path;

  if (
    updates.name != null ||
    updates.special_type !== undefined ||
    updates.tag_type !== undefined ||
    updates.external_id !== undefined ||
    updates.avatar_path !== undefined
  ) {
    const { data: existingRow, error: existingError } = await db
      .from("user_tags")
      .select("*")
      .eq("id", id)
      .eq("user_id", userId)
      .maybeSingle();

    if (existingError) {
      throw existingError;
    }

    const existingTag = existingRow
      ? mapTagRowToEntity(existingRow)
      : undefined;
    const resolvedSpecialType =
      nextSpecialType !== undefined
        ? nextSpecialType
        : existingTag?.special_type;
    const resolvedType =
      nextType !== undefined ? nextType : existingTag?.tag_type;

    if (existingTag?.tag_type != null) {
      throw new Error("Protected tags cannot be edited.");
    }

    if (
      resolvedSpecialType == null &&
      resolvedType == null &&
      nextName != null
    ) {
      const normalizedName = normalizeOrdinaryTagName(nextName);
      if (!normalizedName.length) {
        throw new Error("Tag name is required");
      }

      const conflict = await findOrdinaryTagByName(db, userId, normalizedName, {
        excludeId: id,
      });
      if (conflict) {
        throw new Error(getOrdinaryTagNameConflictMessage(normalizedName));
      }

      nextName = normalizedName;
    }
  }

  const { error } = await db
    .from("user_tags")
    .update({
      name: nextName,
      special_type: nextSpecialType,
      tag_type: nextType,
      hidden: updates.hidden,
      external_id: nextExternalId,
      avatar_path: nextAvatarPath,
      updated_at: getNowIso(now),
    })
    .eq("id", id)
    .eq("user_id", userId);

  if (error) {
    throw error;
  }
}
