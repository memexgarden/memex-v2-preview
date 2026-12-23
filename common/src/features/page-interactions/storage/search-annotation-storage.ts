import {
  readDatabase,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import {
  type ContentEntity,
  type ContentReferences,
  type SearchResultNotePresence,
  type SearchResultNotePresenceByContentEntityId,
  mergeContentEntityReferences,
} from "@app/common/features/page-interactions/types";
import type {
  CommonDataClient,
  CommonJson,
} from "@app/common/features/core/database/database-client-types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import { mapTimestamps } from "@app/common/features/core/database/database-helpers";
import { normalizeContentEntityForUi } from "@app/common/features/core/utils/content/content-entity-row-normalization";
import {
  SearchResultProjection,
  projectContentEntity,
  getRequiredSearchResultContentId,
} from "@app/common/features/core/utils/search/search-result-projection";
import { isChunkSelectorEntity } from "@app/common/features/core/utils/search/chunk-selector-detection";
import {
  parseHybridSearchContentEntityReferences,
  parseHybridSearchReferencedEntityPayloads,
} from "@app/common/features/core/utils/search/hybrid-search-row-mapping";
import { HybridSearchRow } from "../utils/types";
import { getUserId } from "../utils/get-user-id";
import type { ContentEntityRelationshipRow } from "./types";
import {
  getContentEntitiesByIds,
  attachCanonicalTagsToEntities,
} from "./content-entity-query-storage";

type SearchResultNotePresenceRpcRow = {
  result_content_entity_id: string;
  own_has_annotations: boolean;
  own_has_references: boolean;
  own_has_replies: boolean;
  others_have_annotations: boolean;
  others_have_references: boolean;
  others_have_replies: boolean;
};

export async function loadSearchResultNotePresence(
  db: CommonDataClient,
  params: {
    results: ContentEntity[];
    user_id: string;
  },
  read?: StorageReadOptions,
): Promise<SearchResultNotePresenceByContentEntityId> {
  read?.signal?.throwIfAborted();
  const resultContentIds = [
    ...new Set(
      params.results.map(getRequiredSearchResultContentId).filter(isUuidString),
    ),
  ];
  if (resultContentIds.length === 0) {
    return {};
  }

  const data = await readDatabase(read, () =>
    db.rpc("get_search_result_note_presence", {
      p_result_content_entity_ids: resultContentIds,
      p_user_id: params.user_id,
    }),
  );

  const presenceByContentEntityId: SearchResultNotePresenceByContentEntityId =
    {};
  for (const row of (data ?? []) as SearchResultNotePresenceRpcRow[]) {
    const presence: SearchResultNotePresence = {
      resultContentEntityId: row.result_content_entity_id,
      ownHasAnnotations: row.own_has_annotations,
      ownHasReferences: row.own_has_references,
      ownHasReplies: row.own_has_replies,
      othersHaveAnnotations: row.others_have_annotations,
      othersHaveReferences: row.others_have_references,
      othersHaveReplies: row.others_have_replies,
    };
    presenceByContentEntityId[presence.resultContentEntityId] = presence;
  }

  return presenceByContentEntityId;
}

export async function loadDirectSearchAnnotationReferences(
  db: CommonDataClient,
  params: {
    annotations: Array<{
      resultId: string;
      contentEntityId: string;
    }>;
    user_id: string;
    projection?: SearchResultProjection;
  },
  read?: StorageReadOptions,
): Promise<{
  referencedEntities: ContentEntity[];
  referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  >;
}> {
  read?.signal?.throwIfAborted();
  const userId = getUserId({ user_id: params.user_id });
  const resultIdsByContentId = new Map<string, string[]>();
  for (const entry of params.annotations) {
    if (!isUuidString(entry.contentEntityId)) {
      continue;
    }
    const existing = resultIdsByContentId.get(entry.contentEntityId);
    if (existing) {
      existing.push(entry.resultId);
    } else {
      resultIdsByContentId.set(entry.contentEntityId, [entry.resultId]);
    }
  }

  const annotationContentIds = [...resultIdsByContentId.keys()];
  if (annotationContentIds.length === 0) {
    return {
      referencedEntities: [],
      referencesByContentEntityId: {},
    };
  }

  const rawRelationships = await readDatabase(read, () =>
    db
      .from("content_entities_relationships")
      .select("source_id, target_id, relationship_type, created_at")
      .in("source_id", annotationContentIds)
      .eq("relationship_type", "reference")
      .order("created_at", { ascending: true })
      .order("target_id", { ascending: true }),
  );

  const relationships = (
    (rawRelationships ?? []) as ContentEntityRelationshipRow[]
  ).filter(
    (row) =>
      typeof row.source_id === "string" &&
      typeof row.target_id === "string" &&
      isUuidString(row.target_id) &&
      row.relationship_type === "reference",
  );
  if (relationships.length === 0) {
    return {
      referencedEntities: [],
      referencesByContentEntityId: {},
    };
  }

  const targetIds = [...new Set(relationships.map((row) => row.target_id))];
  const loadedTargetsById = new Map<string, ContentEntity>();

  const libraryTargets = await getContentEntitiesByIds(
    db,
    targetIds,
    {
      user_id: userId,
      includeSelectors: true,
    },
    read,
  );
  for (const entity of libraryTargets) {
    if (!isChunkSelectorEntity(entity)) {
      loadedTargetsById.set(entity.id, entity);
    }
  }

  const missingTargetIds = targetIds.filter(
    (targetId) => !loadedTargetsById.has(targetId),
  );
  if (missingTargetIds.length > 0) {
    const directRows = await readDatabase(read, () =>
      db
        .from("content_entities")
        .select(
          "id, type, external_id, user_id, metadata, lifecycle_status, created_at, updated_at",
        )
        .in("id", missingTargetIds),
    );

    const directEntities: ContentEntity[] = [];
    for (const row of directRows ?? []) {
      const metadata =
        row.metadata != null &&
        typeof row.metadata === "object" &&
        !Array.isArray(row.metadata)
          ? (row.metadata as Record<string, unknown>)
          : {};
      if (row.type === "selector" && metadata.selector_type === "text_chunk") {
        continue;
      }

      const isAccessible =
        row.user_id === userId ||
        (row.user_id == null &&
          metadata.private !== true &&
          metadata.public_web_scope !== "user-scoped-web");
      if (!isAccessible) {
        continue;
      }

      const timestamps = mapTimestamps(row);
      const entity = normalizeContentEntityForUi(
        {
          ...metadata,
          status: row.lifecycle_status ?? undefined,
          id: row.id,
          type: row.type,
          external_id: row.external_id,
          user_id: row.user_id,
          created_at: timestamps.created_at,
          updated_at: timestamps.updated_at,
          tag_ids: [],
        } as unknown as ContentEntity,
        { includeHtml: false },
      );
      if (!isChunkSelectorEntity(entity)) {
        directEntities.push(entity);
      }
    }

    if (directEntities.length > 0) {
      const taggedDirectEntities = await attachCanonicalTagsToEntities(
        db,
        userId,
        directEntities,
        read,
      );
      for (const entity of taggedDirectEntities) {
        loadedTargetsById.set(entity.id, entity);
      }
    }
  }

  const projectedReferencedEntitiesById = new Map<string, ContentEntity>();
  const rawReferencesByResultId = new Map<
    string,
    NonNullable<
      ContentReferences["referencesByContentEntityId"]
    >[string]["contentEntityIds"]
  >();

  for (const relationship of relationships) {
    const targetEntity = loadedTargetsById.get(relationship.target_id);
    if (!targetEntity) {
      continue;
    }

    if (!projectedReferencedEntitiesById.has(targetEntity.id)) {
      projectedReferencedEntitiesById.set(
        targetEntity.id,
        projectContentEntity(targetEntity, params.projection),
      );
    }

    const resultIds = resultIdsByContentId.get(relationship.source_id) ?? [];
    for (const resultId of resultIds) {
      const existingRefs = rawReferencesByResultId.get(resultId);
      const nextRef = {
        id: targetEntity.id,
        entityType: targetEntity.type,
      };
      if (existingRefs) {
        existingRefs.push(nextRef);
      } else {
        rawReferencesByResultId.set(resultId, [nextRef]);
      }
    }
  }

  const referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  > = {};
  for (const [resultId, rawRefs] of rawReferencesByResultId.entries()) {
    const mergedRefs = mergeContentEntityReferences(undefined, rawRefs);
    if (mergedRefs.length > 0) {
      referencesByContentEntityId[resultId] = {
        contentEntityIds: mergedRefs,
        tagIds: [],
      };
    }
  }

  return {
    referencedEntities: [...projectedReferencedEntitiesById.values()],
    referencesByContentEntityId,
  };
}

export async function loadDirectSearchResultNoteReferences(
  db: CommonDataClient,
  params: {
    results: Array<{
      resultId: string;
      contentEntityId: string;
    }>;
    user_id: string;
    includeNotes: boolean | { personal: boolean; social: boolean };
    projection?: SearchResultProjection;
  },
  read?: StorageReadOptions,
): Promise<{
  referencedEntities: ContentEntity[];
  referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  >;
}> {
  read?.signal?.throwIfAborted();
  const userId = getUserId({ user_id: params.user_id });
  const resultIdsByContentId = new Map<string, string[]>();
  for (const entry of params.results) {
    if (!isUuidString(entry.contentEntityId)) {
      continue;
    }
    const existing = resultIdsByContentId.get(entry.contentEntityId);
    if (existing) {
      existing.push(entry.resultId);
    } else {
      resultIdsByContentId.set(entry.contentEntityId, [entry.resultId]);
    }
  }

  const uniqueContentIds = [...resultIdsByContentId.keys()];
  if (uniqueContentIds.length === 0) {
    return {
      referencedEntities: [],
      referencesByContentEntityId: {},
    };
  }

  const noteRowsByContentId = new Map<
    string,
    Array<{
      reference_relationships: CommonJson | null;
      referenced_entity_payloads: CommonJson | null;
    }>
  >();

  const concurrency = Math.min(10, uniqueContentIds.length);
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (nextIndex < uniqueContentIds.length) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        const contentEntityId = uniqueContentIds[currentIndex];
        const data = await readDatabase(read, () =>
          db.rpc("memex_search_result_note_references", {
            p_user_id: userId,
            p_result_content_entity_id: contentEntityId,
            p_include_notes: params.includeNotes as CommonJson,
          }),
        );
        noteRowsByContentId.set(
          contentEntityId,
          (data ?? []) as Array<{
            reference_relationships: CommonJson | null;
            referenced_entity_payloads: CommonJson | null;
          }>,
        );
      }
    }),
  );

  const referencedEntitiesById = new Map<string, ContentEntity>();
  const referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  > = {};

  for (const contentEntityId of uniqueContentIds) {
    const rows = noteRowsByContentId.get(contentEntityId) ?? [];
    const collectedRefs: NonNullable<
      ContentReferences["referencesByContentEntityId"]
    >[string]["contentEntityIds"] = [];

    for (const row of rows) {
      const syntheticRow: HybridSearchRow & {
        entity: ContentEntity;
      } = {
        payload: null,
        fts_score: 0,
        vector_score: 0,
        matched_source_content_id: null,
        reference_relationships: row.reference_relationships,
        referenced_entity_payloads: row.referenced_entity_payloads,
        entity: { id: contentEntityId } as ContentEntity,
      };
      const rowReferencedEntities = parseHybridSearchReferencedEntityPayloads(
        syntheticRow,
      ).filter((entity) => !isChunkSelectorEntity(entity));
      const rowReferencedEntityIds = new Set(
        rowReferencedEntities.map((entity) => entity.id),
      );
      const rowReferencedEntityTypesById = new Map(
        rowReferencedEntities.map((entity) => [entity.id, entity.type]),
      );
      for (const entity of rowReferencedEntities) {
        referencedEntitiesById.set(
          entity.id,
          projectContentEntity(entity, params.projection),
        );
      }

      const contentEntityReferences = parseHybridSearchContentEntityReferences(
        syntheticRow,
      )
        .filter((reference) => rowReferencedEntityIds.has(reference.id))
        .map((reference) => ({
          ...reference,
          entityType:
            reference.entityType ??
            rowReferencedEntityTypesById.get(reference.id),
        }));
      collectedRefs.push(...contentEntityReferences);
    }

    const mergedRefs = mergeContentEntityReferences(undefined, collectedRefs);
    if (mergedRefs.length > 0) {
      const resultIds = resultIdsByContentId.get(contentEntityId) ?? [];
      for (const resultId of resultIds) {
        referencesByContentEntityId[resultId] = {
          contentEntityIds: mergedRefs,
          tagIds: [],
        };
      }
    }
  }

  return {
    referencedEntities: [...referencedEntitiesById.values()],
    referencesByContentEntityId,
  };
}
