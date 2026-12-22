import type {
  AnnotationEntity,
  ContentEntity,
  SelectorEntity,
  ChatThreadEntity,
  ChatThreadsForContentIdResult,
} from "@app/common/features/page-interactions/types";
import type {
  CommonDataClient,
  CommonJson,
} from "@app/common/features/core/database/database-client-types";
import { mapTimestamps } from "@app/common/features/core/database/database-helpers";
import { assertAuthenticatedUserId } from "@app/common/features/core/database/auth-assertion";
import { normalizeStoredAnnotationContent } from "@app/common/features/core/utils/content/content-entity-row-normalization";
import {
  resolveContentEntityIdForUser,
  getReferenceContentIdsByLibraryIds,
} from "./library-entry-lookup-storage";
import {
  getContentEntitiesByIds,
  getContentEntitiesByRpc,
} from "./content-entity-query-storage";
import { getTagEntities } from "./tag-query-storage";

type AIChatContextReferenceRelationshipType =
  "chunks" | "selector" | "reference" | "reply";

type AIChatContextReferenceRow = {
  target_id: string;
  source_id: string;
  source_type: string;
  source_user_id: string | null;
  external_id: string | null;
  metadata: CommonJson | null;
  created_at: string | null;
  updated_at: string | null;
  relationship_type: AIChatContextReferenceRelationshipType | null;
};

export type AIChatContextReferencesByEntity = Record<
  string,
  {
    selectors: Record<string, SelectorEntity>;
    annotations: Record<string, AnnotationEntity>;
    annotationReferenceIds: Record<string, string[]>;
  }
>;

export async function getChatThreadsForContentId(
  db: CommonDataClient,
  userId: string,
  contentId: string,
): Promise<ChatThreadsForContentIdResult> {
  const targetContentId = await resolveContentEntityIdForUser(db, {
    userId,
    idOrContentId: contentId,
  });
  if (!targetContentId) {
    return {
      threads: [],
      references: { contentEntities: [], tagEntities: [] },
    };
  }

  const { data: refRows, error: refError } = await db
    .from("content_entities_relationships")
    .select("source_id")
    .eq("target_id", targetContentId);
  if (refError) {
    throw refError;
  }
  const threadContentIds = [
    ...new Set(
      (refRows ?? []).map((r) => (r as { source_id: string }).source_id),
    ),
  ];
  if (threadContentIds.length === 0) {
    return {
      threads: [],
      references: { contentEntities: [], tagEntities: [] },
    };
  }
  const { data: typeRows, error: typeError } = await db
    .from("content_entities")
    .select("id")
    .in("id", threadContentIds)
    .eq("type", "chatThread")
    .eq("user_id", userId);
  if (typeError) {
    throw typeError;
  }
  const chatThreadContentIds = (typeRows ?? []).map(
    (r) => (r as { id: string }).id,
  );
  if (chatThreadContentIds.length === 0) {
    return {
      threads: [],
      references: { contentEntities: [], tagEntities: [] },
    };
  }
  // Fetch chat thread entities using new RPC (includes tag_ids in payload)
  const threadEntities = await getContentEntitiesByRpc(
    db,
    userId,
    chatThreadContentIds,
    ["chatThread"],
  );
  if (threadEntities.length === 0) {
    return {
      threads: [],
      references: { contentEntities: [], tagEntities: [] },
    };
  }

  const { data: libData, error: libraryError } = await db
    .from("user_content_entities")
    .select("id, content_id")
    .eq("user_id", userId)
    .in("content_id", chatThreadContentIds);
  if (libraryError) {
    throw libraryError;
  }

  const contentIdToLibraryId = new Map<string, string>();
  for (const lib of libData ?? []) {
    const row = lib as { id: string; content_id: string };
    contentIdToLibraryId.set(row.content_id, row.id);
  }

  const libraryIds = threadEntities
    .map((e) => contentIdToLibraryId.get(e.id))
    .filter(Boolean) as string[];
  const refsByLibrary = await getReferenceContentIdsByLibraryIds(
    db,
    libraryIds,
  );

  const threads = threadEntities.map((entity) => {
    const libId = contentIdToLibraryId.get(entity.id);
    const refContentIds = libId ? (refsByLibrary.get(libId) ?? []) : [];
    const chatThread = entity as ChatThreadEntity;
    return {
      ...chatThread,
      user_id: userId,
      reference_content_ids: refContentIds,
    };
  });

  const contentIdsToFetch = new Set<string>([targetContentId]);
  const tag_idsToFetch = new Set<string>();
  for (const entity of threadEntities) {
    const libId = contentIdToLibraryId.get(entity.id);
    if (libId) {
      for (const id of refsByLibrary.get(libId) ?? []) {
        contentIdsToFetch.add(id);
      }
    }
    const tag_ids =
      "tag_ids" in entity
        ? (entity as ContentEntity & { tag_ids?: string[] }).tag_ids
        : [];
    for (const tagId of tag_ids ?? []) {
      tag_idsToFetch.add(tagId);
    }
  }

  const [contentEntities, tagEntities] = await Promise.all([
    getContentEntitiesByIds(db, Array.from(contentIdsToFetch), {
      user_id: userId,
    }),
    tag_idsToFetch.size > 0
      ? getTagEntities(db, [...tag_idsToFetch], { user_id: userId })
      : Promise.resolve([]),
  ]);
  return {
    threads,
    references: { contentEntities, tagEntities },
  };
}

export async function getAIChatContextReferencesForEntityIds(
  db: CommonDataClient,
  entityIds: string[],
  userId: string,
): Promise<AIChatContextReferencesByEntity> {
  if (entityIds.length === 0) return {};

  const uid = assertAuthenticatedUserId(userId);
  const { data, error } = await (
    db as unknown as {
      rpc: (
        fn: string,
        args: Record<string, unknown>,
      ) => Promise<{
        data: AIChatContextReferenceRow[] | null;
        error: { message?: string } | null;
      }>;
    }
  ).rpc("get_ai_chat_context_references_for_targets", {
    p_user_id: uid,
    p_target_content_entity_ids: entityIds,
  });

  if (error) {
    throw new Error(
      `Failed to load AI chat context references: ${
        error.message ?? String(error)
      }`,
    );
  }

  const result: AIChatContextReferencesByEntity = Object.fromEntries(
    entityIds.map((entityId) => [
      entityId,
      {
        selectors: {},
        annotations: {},
        annotationReferenceIds: {},
      },
    ]),
  );
  const selectorToParentId = new Map<string, string>();

  for (const row of (data ?? []).filter(
    (candidate) => candidate.source_type === "selector",
  )) {
    const metadata =
      row.metadata && typeof row.metadata === "object"
        ? (row.metadata as Record<string, unknown>)
        : {};
    const entity: SelectorEntity = {
      id: row.source_id,
      type: "selector",
      selector_type: metadata.selector_type,
      target_id: row.target_id,
      user_id: row.source_user_id ?? undefined,
      external_id: row.external_id ?? undefined,
      created_at: mapTimestamps(row).created_at,
      updated_at: mapTimestamps(row).updated_at,
      ...metadata,
    } as SelectorEntity;

    result[row.target_id] ??= {
      selectors: {},
      annotations: {},
      annotationReferenceIds: {},
    };
    result[row.target_id].selectors[row.source_id] = entity;
    selectorToParentId.set(row.source_id, row.target_id);
  }

  for (const row of (data ?? []).filter(
    (candidate) => candidate.source_type === "annotation",
  )) {
    const metadata =
      row.metadata && typeof row.metadata === "object"
        ? (row.metadata as Record<string, unknown>)
        : {};
    if (row.source_type !== "annotation") {
      continue;
    }

    const parentTargetId =
      selectorToParentId.get(row.target_id) ?? row.target_id;
    result[parentTargetId] ??= {
      selectors: {},
      annotations: {},
      annotationReferenceIds: {},
    };

    const annotation: AnnotationEntity = {
      id: row.source_id,
      type: "annotation",
      user_id: row.source_user_id ?? undefined,
      external_id: row.external_id ?? undefined,
      content: normalizeStoredAnnotationContent(
        metadata.content,
        row.source_id,
      ),
      text: typeof metadata.text === "string" ? metadata.text : "",
      created_at: mapTimestamps(row).created_at,
      updated_at: mapTimestamps(row).updated_at,
      ...metadata,
    } as AnnotationEntity;

    result[parentTargetId].annotations[row.source_id] = annotation;
    const referenceIds =
      result[parentTargetId].annotationReferenceIds[row.source_id] ?? [];
    if (!referenceIds.includes(row.target_id)) {
      referenceIds.push(row.target_id);
    }
    result[parentTargetId].annotationReferenceIds[row.source_id] = referenceIds;
  }

  return result;
}
