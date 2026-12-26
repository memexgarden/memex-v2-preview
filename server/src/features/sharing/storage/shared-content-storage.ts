import { Effect } from "effect";
import type { BackendDatabaseClient } from "~/features/core/database/database";
import { readPostgrestEffect } from "~/features/core/storage/backend-read-query";
import { readByIdsEffect } from "~/features/core/storage/read-by-ids";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import { getSpecialTagTypeFromTag } from "@app/common/features/content-tags/types";
import type { SharedContentIdentity } from "./types";

export function getContentEntityIdentity(
  db: BackendDatabaseClient,
  contentId: string,
): Effect.Effect<SharedContentIdentity | null, unknown> {
  return Effect.gen(function* () {
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("content_entities")
        .select("type, external_id")
        .eq("id", contentId)
        .abortSignal(signal)
        .maybeSingle(),
    );

    return data
      ? { type: data.type, externalId: data.external_id?.trim() || null }
      : null;
  });
}

export function getShareableContentEntityById(
  db: BackendDatabaseClient,
  params: {
    ownerUserId: string;
    contentEntityId: string;
  },
): Effect.Effect<
  {
    id: string;
    content_type: string;
    external_id: string | null;
  } | null,
  unknown
> {
  return Effect.gen(function* () {
    const contentEntity = yield* readPostgrestEffect((signal) =>
      db
        .from("content_entities")
        .select("id, type, external_id, user_id")
        .eq("id", params.contentEntityId)
        .abortSignal(signal)
        .maybeSingle(),
    );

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
  });
}

export function getUserLibraryEntryIdForContentId(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityId: string;
  },
): Effect.Effect<string | null, unknown> {
  return Effect.gen(function* () {
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("user_content_entities")
        .select("id")
        .eq("user_id", params.userId)
        .eq("content_id", params.contentEntityId)
        .abortSignal(signal)
        .maybeSingle(),
    );

    return data?.id ?? null;
  });
}

export function getPublicAnnotationById(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Effect.Effect<
  {
    id: string;
    content_type: "annotation";
    owner_user_id: string;
  } | null,
  unknown
> {
  return Effect.gen(function* () {
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("content_entities")
        .select("id, type, user_id, metadata")
        .eq("id", contentEntityId)
        .abortSignal(signal)
        .maybeSingle(),
    );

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
  });
}

export function getContentEntityReferenceContentIds(
  db: BackendDatabaseClient,
  params: {
    contentEntityId: string;
  },
): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    const relationshipRows = yield* readPostgrestEffect((signal) =>
      db
        .from("content_entities_relationships")
        .select("target_id")
        .eq("source_id", params.contentEntityId)
        .abortSignal(signal),
    );

    const targetIds = Array.from(
      new Set(
        (relationshipRows ?? [])
          .map((row) => row.target_id)
          .filter((value): value is string => value.length > 0),
      ),
    );
    const privateAnnotationIds = new Set(
      yield* listPrivateAnnotationIds(db, targetIds),
    );

    return targetIds.filter((id) => !privateAnnotationIds.has(id));
  });
}

export function listPrivateAnnotationIds(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
): Effect.Effect<string[], unknown> {
  return readByIdsEffect(contentEntityIds, (batch, signal) =>
    db
      .from("content_entities")
      .select("id")
      .in("id", batch)
      .eq("type", "annotation")
      .eq("metadata->>private", "true")
      .abortSignal(signal),
  ).pipe(Effect.map((rows) => rows.map((row) => row.id)));
}

export function getOwnerTagEntitiesByIds(
  db: BackendDatabaseClient,
  params: {
    ownerUserId: string;
    tagIds: string[];
  },
): Effect.Effect<TagEntity[], unknown> {
  return readByIdsEffect(params.tagIds, (batch, signal) =>
    db
      .from("user_tags")
      .select("*")
      .eq("user_id", params.ownerUserId)
      .in("id", batch)
      .abortSignal(signal),
  ).pipe(
    Effect.map((rows) =>
      rows.map((row) => ({
        id: row.id,
        name: row.name,
        created_at: new Date(row.created_at).getTime(),
        updated_at: new Date(row.updated_at).getTime(),
        special_type: getSpecialTagTypeFromTag({
          id: row.id,
          name: row.name,
          special_type: row.special_type,
        }),
        hidden: row.hidden,
      })),
    ),
  );
}
