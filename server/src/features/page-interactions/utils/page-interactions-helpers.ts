import type { Database } from "@app/common/storage/database.types";

export type ContentEntityRow =
  Database["public"]["Tables"]["content_entities"]["Row"];
export type StoredEntityWithStatus<T> = T & { status?: string };
export type StoredQuotedEntity<T> = StoredEntityWithStatus<T> & {
  external_id: ContentEntityRow["external_id"];
};
