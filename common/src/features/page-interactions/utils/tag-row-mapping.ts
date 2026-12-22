import type { TagEntity } from "@app/common/features/page-interactions/types";
import {
  getTagTypeFromTag,
  getSpecialTagTypeFromTag,
} from "@app/common/features/page-interactions/constants";
import type { CommonJson } from "@app/common/storage/database-client-types";
import { toCommonJson } from "./content-entity-row-normalization";
import { isRecord } from "./is-record";

export const mapTagRowToEntity = (row: {
  id: string;
  name: string;
  user_id?: string | null;
  created_at: string | number;
  updated_at: string | number;
  special_type?: string | null;
  tag_type?: string | null;
  hidden?: boolean | null;
  external_id?: string | null;
  avatar_path?: string | null;
}): TagEntity => {
  const specialType = getSpecialTagTypeFromTag({
    id: row.id,
    name: row.name,
    special_type: row.special_type,
  });

  return {
    id: row.id,
    name: row.name,
    user_id: row.user_id ?? undefined,
    created_at:
      typeof row.created_at === "number"
        ? row.created_at
        : new Date(row.created_at).getTime(),
    updated_at:
      typeof row.updated_at === "number"
        ? row.updated_at
        : new Date(row.updated_at).getTime(),
    special_type: specialType,
    tag_type: getTagTypeFromTag({
      tag_type: row.tag_type,
    }),
    hidden: row.hidden === true,
    external_id: row.external_id ?? undefined,
    avatar_path: row.avatar_path ?? undefined,
  };
};

function mapLibraryResourceTag(value: unknown): TagEntity | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === "string" ? value.id : "";
  const name = typeof value.name === "string" ? value.name : "";
  const createdAt = value.created_at;
  const updatedAt = value.updated_at;
  if (
    !id ||
    !name ||
    (typeof createdAt !== "string" && typeof createdAt !== "number") ||
    (typeof updatedAt !== "string" && typeof updatedAt !== "number")
  ) {
    return null;
  }

  return mapTagRowToEntity({
    id,
    name,
    user_id: typeof value.user_id === "string" ? value.user_id : null,
    created_at: createdAt,
    updated_at: updatedAt,
    special_type:
      typeof value.special_type === "string" ? value.special_type : null,
    tag_type: typeof value.tag_type === "string" ? value.tag_type : null,
    hidden: value.hidden === true,
    external_id:
      typeof value.external_id === "string" ? value.external_id : null,
    avatar_path:
      typeof value.avatar_path === "string" ? value.avatar_path : null,
  });
}

function mapLibraryResourceTags(value: unknown): TagEntity[] {
  const payload = isRecord(value) ? value : {};
  const rows = Array.isArray(payload.tags)
    ? payload.tags
    : Array.isArray(payload.tagEntities)
      ? payload.tagEntities
      : [];

  return rows
    .map(mapLibraryResourceTag)
    .filter((tag): tag is TagEntity => tag != null);
}

function buildLibraryResourceUserScope(
  userId: string,
  options?: { user_id?: string },
): CommonJson {
  return toCommonJson(
    options?.user_id == null
      ? { type: "currentUser" }
      : { type: "user", userId },
  );
}

export const isUniqueViolationError = (error: unknown): boolean => {
  if (!error || typeof error !== "object") {
    return false;
  }
  const maybeError = error as { code?: string; message?: string };
  return (
    maybeError.code === "23505" ||
    maybeError.message?.toLowerCase().includes("duplicate key") === true
  );
};

export const normalizeOrdinaryTagName = (name: string): string => name.trim();

export const getOrdinaryTagLookupKey = (name: string): string =>
  normalizeOrdinaryTagName(name).toLowerCase();

export function isUserLibraryTagAttachProvisioningDelayError(
  error: unknown,
): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const message = String(
    (error as { message?: unknown }).message ?? "",
  ).toLowerCase();

  return (
    message.includes("user_content_entity_tags_content_entity_id_fkey") ||
    message.includes("user_content_entity_tags_tag_id_fkey") ||
    message.includes("user_content_entity_tags_user_library_id_fkey") ||
    message.includes("content entity not found for id") ||
    message.includes("user library entry not found for id")
  );
}
