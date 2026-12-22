import type { TagEntity } from "@app/common/features/page-interactions/types";
import {
  getTagTypeFromTag,
  getSpecialTagTypeFromTag,
} from "@app/common/features/page-interactions/constants";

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
