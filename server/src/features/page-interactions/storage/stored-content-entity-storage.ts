import { Effect } from "effect";
import type {
  LinkedInContentEntity,
  TweetContentEntity,
} from "@app/common/features/page-interactions/types";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import { readByIdsEffect } from "../../core/storage/read-by-ids";
import type {
  ContentEntityRow,
  StoredEntityWithStatus,
  StoredQuotedEntity,
} from "../types";
import { toMetadataObject } from "../utils/to-metadata-object";
import type { ContentEntityLookupRow, StoredContentEntityRow } from "./types";

export async function getStoredContentEntity(
  db: BackendDatabaseClient,
  params: {
    contentEntityId?: string;
    type?: ContentEntityRow["type"];
    externalId?: string;
  },
): Promise<StoredContentEntityRow | null> {
  let query = db
    .from("content_entities")
    .select(
      "id, type, external_id, user_id, metadata, lifecycle_status, created_at, updated_at",
    );

  if (params.contentEntityId) {
    query = query.eq("id", params.contentEntityId);
  }
  if (params.type) query = query.eq("type", params.type);
  if (params.externalId) {
    query = query.eq("external_id", params.externalId);
  }

  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return data;
}

export async function loadSharedTwitterContentEntity(
  db: BackendDatabaseClient,
  externalId: string,
): Promise<StoredEntityWithStatus<TweetContentEntity> | null> {
  const data = await getStoredContentEntity(db, {
    externalId,
    type: "twitter",
  });
  if (!data?.id) return null;

  const metadata = toMetadataObject(data.metadata) as Omit<
    TweetContentEntity,
    "id" | "type"
  >;
  return {
    ...metadata,
    status: data.lifecycle_status ?? undefined,
    id: data.id,
    type: "twitter",
  };
}

export async function loadStoredQuotedLinkedInPost(
  db: BackendDatabaseClient,
  contentEntityId?: string,
): Promise<StoredQuotedEntity<LinkedInContentEntity> | null> {
  const id = contentEntityId?.trim();
  if (!id) return null;

  const data = await getStoredContentEntity(db, {
    contentEntityId: id,
    type: "linkedin",
  });
  if (!data?.id) return null;

  const metadata = toMetadataObject(data.metadata) as Omit<
    LinkedInContentEntity,
    "id" | "type" | "external_id"
  >;
  return {
    ...metadata,
    status: data.lifecycle_status ?? undefined,
    id: data.id,
    external_id: data.external_id,
    type: "linkedin",
  };
}

export async function loadStoredQuotedTweet(
  db: BackendDatabaseClient,
  contentEntityId?: string,
): Promise<StoredQuotedEntity<TweetContentEntity> | null> {
  const id = contentEntityId?.trim();
  if (!id) return null;

  const data = await getStoredContentEntity(db, {
    contentEntityId: id,
    type: "twitter",
  });
  if (!data?.id) return null;

  const metadata = toMetadataObject(data.metadata) as Omit<
    TweetContentEntity,
    "id" | "type" | "external_id"
  >;
  return {
    ...metadata,
    status: data.lifecycle_status ?? undefined,
    id: data.id,
    external_id: data.external_id,
    type: "twitter",
  };
}

export function listOwnedContentRows(
  db: BackendDatabaseClient,
  params: {
    type: ContentEntityRow["type"];
    externalId: string;
    userId: string;
  },
): Effect.Effect<{ id: string; isInLibrary: boolean }[], unknown> {
  return readPostgrestEffect((signal) =>
    db
      .from("content_entities")
      .select("id, user_content_entities(user_id)")
      .eq("type", params.type)
      .eq("external_id", params.externalId)
      .eq("user_id", params.userId)
      .eq("user_content_entities.user_id", params.userId)
      .order("created_at")
      .order("id")
      .abortSignal(signal),
  ).pipe(
    Effect.map((rows) =>
      rows.map((row) => ({
        id: row.id,
        isInLibrary: row.user_content_entities.length > 0,
      })),
    ),
  );
}

export function listContentEntityLookupRows(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
): Effect.Effect<ContentEntityLookupRow[], unknown> {
  return readByIdsEffect(contentEntityIds, (batch, signal) =>
    db
      .from("content_entities")
      .select("id, type, user_id, external_id")
      .in("id", batch)
      .abortSignal(signal),
  );
}
