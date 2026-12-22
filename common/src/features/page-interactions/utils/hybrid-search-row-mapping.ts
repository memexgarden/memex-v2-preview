import {
  parseNamedEntitySearchEvidence,
  type NamedEntitySearchEvidence,
} from "@app/common/features/named-entities/types";
import type {
  TagEntity,
  ContentEntity,
  ContentReferences,
} from "@app/common/features/page-interactions/types";
import { mergeContentEntityReferences } from "@app/common/features/page-interactions/types";
import type { CommonJson } from "@app/common/storage/database-client-types";
import type {
  SearchChunkContextEntry,
  SearchChunkMatchContext,
} from "@app/common/features/cloud-functions/services/types";
import { asRecord, asContentEntity } from "./content-entity-row-normalization";
import { mapTagRowToEntity } from "./tag-row-mapping";
import {
  SearchResultProjection,
  projectContentEntity,
} from "./search-result-projection";
import { isChunkSelectorEntity } from "./chunk-selector-detection";

/**
 * Row type returned by the hybrid_search_v2 RPC function.
 * Returns JSONB payload (ContentEntity shape) plus fts_score and vector_score.
 */
export interface HybridSearchRow {
  payload: CommonJson;
  fts_score: number;
  vector_score: number;
  matched_source_content_id: string | null;
  matched_source_content_matches?: CommonJson | null;
  reference_relationships?: CommonJson | null;
  referenced_entity_payloads?: CommonJson | null;
}

export type HybridSearchChunkMatch = {
  resultId: string;
  contentEntityId: string;
  sourceContentEntityId: string;
  evidenceScore?: number;
  contributionScore?: number;
  namedEntityEvidence?: NamedEntitySearchEvidence[];
};

type HybridSearchMatchedSourceContentMatch = {
  sourceContentEntityId: string;
  evidenceScore?: number;
  contributionScore?: number;
  chunk?: SearchChunkContextEntry;
};

export function takeLibraryBrowseCursor(
  rows: HybridSearchRow[],
): string | undefined {
  const cursor = asRecord(rows.at(-1)?.payload).libraryBrowseCursor;
  if (typeof cursor !== "string") {
    return undefined;
  }
  for (const row of rows) {
    delete asRecord(row.payload).libraryBrowseCursor;
  }
  return cursor;
}

const parseHybridSearchNamedEntityEvidence = (
  payload: CommonJson,
): NamedEntitySearchEvidence[] => {
  if (
    payload == null ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    return [];
  }
  return parseNamedEntitySearchEvidence(payload.namedEntityEvidence);
};

type SearchReferenceRow = Pick<
  HybridSearchRow,
  "reference_relationships" | "referenced_entity_payloads"
>;

export function mapSearchReferenceRows(
  rows: Array<SearchReferenceRow & { entity: { id: string } }>,
  projection?: SearchResultProjection,
) {
  const referencedEntitiesById = new Map<string, ContentEntity>();
  const referencedTagsById = new Map<string, TagEntity>();
  const referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  > = {};
  for (const row of rows) {
    const contentEntityId = row.entity.id;
    const referencedEntities = parseHybridSearchReferencedEntityPayloads(
      row,
    ).filter((entity) => !isChunkSelectorEntity(entity));
    const referencedTags = parseHybridSearchReferencedTagPayloads(row);
    const referencedEntityIds = new Set(
      referencedEntities.map((entity) => entity.id),
    );
    for (const entity of referencedEntities) {
      referencedEntitiesById.set(
        entity.id,
        projectContentEntity(entity, projection),
      );
    }
    for (const tag of referencedTags) {
      referencedTagsById.set(tag.id, tag);
    }

    const referencedEntityTypesById = new Map(
      referencedEntities.map((entity) => [entity.id, entity.type]),
    );
    const contentEntityReferences = parseHybridSearchContentEntityReferences(
      row,
    )
      .filter((reference) => referencedEntityIds.has(reference.id))
      .map((reference) => ({
        ...reference,
        entityType:
          reference.entityType ?? referencedEntityTypesById.get(reference.id),
      }));
    if (contentEntityReferences.length > 0) {
      referencesByContentEntityId[contentEntityId] = {
        contentEntityIds: mergeContentEntityReferences(
          undefined,
          contentEntityReferences,
        ),
        tagIds: [],
      };
    }
  }
  return {
    referencedEntities: [...referencedEntitiesById.values()],
    referencedTags: [...referencedTagsById.values()],
    referencesByContentEntityId,
  };
}

export const mapHybridSearchRowsToContentEntities = (
  rows: HybridSearchRow[],
  projection?: SearchResultProjection,
): {
  results: ContentEntity[];
  referencedEntities: ContentEntity[];
  referencedTags: TagEntity[];
  referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  >;
  chunkMatches: HybridSearchChunkMatch[];
  exactChunkMatchesByResultId: Record<string, SearchChunkMatchContext[]>;
} => {
  const seenResultEntityIds = new Set<string>();
  const chunkMatches: HybridSearchChunkMatch[] = [];
  const exactChunkMatchesByResultId: Record<string, SearchChunkMatchContext[]> =
    {};
  const parsedRows = rows
    .map((row) => ({
      ...row,
      entity: asContentEntity(row.payload),
      matchedSourceContentId: row.matched_source_content_id,
      matchedSourceContentMatches:
        parseHybridSearchMatchedSourceContentMatches(row),
    }))
    .filter(
      (
        row,
      ): row is {
        payload: CommonJson;
        fts_score: number;
        vector_score: number;
        matched_source_content_id: string | null;
        matched_source_content_matches?: CommonJson | null;
        reference_relationships?: CommonJson | null;
        referenced_entity_payloads?: CommonJson | null;
        entity: ContentEntity;
        matchedSourceContentId: string | null;
        matchedSourceContentMatches: HybridSearchMatchedSourceContentMatch[];
      } => row.entity != null,
    );

  const seenChunkMatchKeys = new Set<string>();
  for (const row of parsedRows) {
    const contentEntityId = row.entity.id;
    if (typeof contentEntityId !== "string") {
      continue;
    }
    const namedEntityEvidence = parseHybridSearchNamedEntityEvidence(
      row.payload,
    );
    const getNamedEntityEvidenceForSource = (sourceContentEntityId: string) => {
      const evidence = namedEntityEvidence.filter(
        (entry) => entry.sourceContentEntityId === sourceContentEntityId,
      );
      return evidence.length > 0 ? evidence : undefined;
    };

    if (row.matchedSourceContentMatches.length > 0) {
      const exactChunkMatches = row.matchedSourceContentMatches
        .filter(
          (
            match,
          ): match is HybridSearchMatchedSourceContentMatch & {
            chunk: SearchChunkContextEntry;
          } => match.chunk != null,
        )
        .map((match): SearchChunkMatchContext => ({
          matchedSourceContentId: match.sourceContentEntityId,
          evidenceScore: match.evidenceScore,
          contributionScore: match.contributionScore,
          namedEntityEvidence: getNamedEntityEvidenceForSource(
            match.sourceContentEntityId,
          ),
          chunks: [match.chunk],
        }));

      if (exactChunkMatches.length > 0) {
        exactChunkMatchesByResultId[row.entity.id] = [
          ...(exactChunkMatchesByResultId[row.entity.id] ?? []),
          ...exactChunkMatches,
        ];
      }

      for (const match of row.matchedSourceContentMatches) {
        const key = `${row.entity.id}:${match.sourceContentEntityId}`;
        if (seenChunkMatchKeys.has(key)) {
          continue;
        }
        seenChunkMatchKeys.add(key);
        chunkMatches.push({
          resultId: row.entity.id,
          contentEntityId,
          sourceContentEntityId: match.sourceContentEntityId,
          evidenceScore: match.evidenceScore,
          contributionScore: match.contributionScore,
          namedEntityEvidence: getNamedEntityEvidenceForSource(
            match.sourceContentEntityId,
          ),
        });
      }
      continue;
    }

    if (typeof row.matchedSourceContentId !== "string") {
      continue;
    }

    const key = `${row.entity.id}:${row.matchedSourceContentId}`;
    if (seenChunkMatchKeys.has(key)) {
      continue;
    }
    seenChunkMatchKeys.add(key);
    chunkMatches.push({
      resultId: row.entity.id,
      contentEntityId,
      sourceContentEntityId: row.matchedSourceContentId,
      namedEntityEvidence: getNamedEntityEvidenceForSource(
        row.matchedSourceContentId,
      ),
    });
  }

  const results = parsedRows
    .filter((row) => {
      const entity = row.entity;
      if (seenResultEntityIds.has(entity.id)) {
        return false;
      }
      seenResultEntityIds.add(entity.id);
      return true;
    })
    .map((row) => projectContentEntity(row.entity, projection));

  return {
    results,
    ...mapSearchReferenceRows(parsedRows, projection),
    chunkMatches,
    exactChunkMatchesByResultId,
  };
};

export const parseHybridSearchContentEntityReferences = (
  row: SearchReferenceRow & { entity?: { id: string } },
): NonNullable<
  ContentReferences["referencesByContentEntityId"]
>[string]["contentEntityIds"] => {
  const relationships = row.reference_relationships;
  if (!Array.isArray(relationships)) {
    return [];
  }

  const references: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  >[string]["contentEntityIds"] = [];
  for (const rawRelationship of relationships) {
    if (!rawRelationship || typeof rawRelationship !== "object") {
      continue;
    }

    const relationship = rawRelationship as Record<string, unknown>;
    const relationshipType =
      typeof relationship.relationshipType === "string"
        ? relationship.relationshipType
        : typeof relationship.relationship_type === "string"
          ? relationship.relationship_type
          : null;
    const targetId =
      typeof relationship.targetId === "string"
        ? relationship.targetId
        : typeof relationship.target_id === "string"
          ? relationship.target_id
          : null;
    const sourceId =
      typeof relationship.sourceId === "string"
        ? relationship.sourceId
        : typeof relationship.source_id === "string"
          ? relationship.source_id
          : null;
    const sharedResourceId =
      typeof relationship.sharedResourceId === "string"
        ? relationship.sharedResourceId
        : typeof relationship.shared_resource_id === "string"
          ? relationship.shared_resource_id
          : null;
    const referenceMetadata =
      sharedResourceId != null ? { sharedResourceIds: [sharedResourceId] } : {};

    if (
      relationshipType === "reference" &&
      targetId === row.entity?.id &&
      sourceId
    ) {
      references.push({ id: sourceId, ...referenceMetadata });
    } else if (relationshipType === "reference" && targetId) {
      references.push({ id: targetId, ...referenceMetadata });
    }

    if (relationshipType === "reply" && sourceId) {
      references.push({
        id: sourceId,
        type: "reply",
        ...referenceMetadata,
      });
    }

    if (relationshipType === "quote" && sourceId) {
      references.push({
        id: sourceId,
        type: "quote",
        ...referenceMetadata,
      });
    }
  }

  return mergeContentEntityReferences(undefined, references);
};

export const parseHybridSearchReferencedEntityPayloads = (
  row: SearchReferenceRow,
): ContentEntity[] => {
  const payloads = row.referenced_entity_payloads;
  if (!Array.isArray(payloads)) {
    return [];
  }

  const entities: ContentEntity[] = [];
  for (const payload of payloads) {
    if (
      payload &&
      typeof payload === "object" &&
      (payload as Record<string, unknown>).type === "tag"
    ) {
      continue;
    }

    const entity = asContentEntity(payload);
    if (entity) {
      entities.push(entity);
    }
  }

  return entities;
};

const parseHybridSearchReferencedTagPayloads = (
  row: SearchReferenceRow,
): TagEntity[] => {
  const payloads = row.referenced_entity_payloads;
  if (!Array.isArray(payloads)) {
    return [];
  }

  const tags: TagEntity[] = [];
  for (const payload of payloads) {
    if (!payload || typeof payload !== "object") {
      continue;
    }

    const tagPayload = payload as Record<string, unknown>;
    if (
      tagPayload.type !== "tag" ||
      typeof tagPayload.id !== "string" ||
      typeof tagPayload.name !== "string" ||
      (typeof tagPayload.created_at !== "string" &&
        typeof tagPayload.created_at !== "number") ||
      (typeof tagPayload.updated_at !== "string" &&
        typeof tagPayload.updated_at !== "number")
    ) {
      continue;
    }

    tags.push(
      mapTagRowToEntity({
        id: tagPayload.id,
        name: tagPayload.name,
        created_at: tagPayload.created_at,
        updated_at: tagPayload.updated_at,
        special_type:
          typeof tagPayload.special_type === "string"
            ? tagPayload.special_type
            : null,
        tag_type:
          typeof tagPayload.tag_type === "string" ? tagPayload.tag_type : null,
        external_id:
          typeof tagPayload.external_id === "string"
            ? tagPayload.external_id
            : null,
        avatar_path:
          typeof tagPayload.avatar_path === "string"
            ? tagPayload.avatar_path
            : null,
      }),
    );
  }

  return tags;
};

const parseHybridSearchMatchedSourceContentMatches = (
  row: HybridSearchRow,
): HybridSearchMatchedSourceContentMatch[] => {
  const rawMatches = row.matched_source_content_matches;
  if (!Array.isArray(rawMatches)) {
    return [];
  }

  const parsedMatches: HybridSearchMatchedSourceContentMatch[] = [];
  for (const rawMatch of rawMatches) {
    if (!rawMatch || typeof rawMatch !== "object") {
      continue;
    }

    const match = rawMatch as Record<string, unknown>;
    const sourceContentEntityId =
      typeof match.sourceContentEntityId === "string"
        ? match.sourceContentEntityId
        : typeof match.source_content_entity_id === "string"
          ? match.source_content_entity_id
          : null;

    if (!sourceContentEntityId) {
      continue;
    }

    parsedMatches.push({
      sourceContentEntityId,
      evidenceScore:
        typeof match.evidenceScore === "number"
          ? match.evidenceScore
          : typeof match.evidence_score === "number"
            ? match.evidence_score
            : undefined,
      contributionScore:
        typeof match.contributionScore === "number"
          ? match.contributionScore
          : typeof match.contribution_score === "number"
            ? match.contribution_score
            : undefined,
      chunk: parseHybridSearchMatchedSourceContentChunk(match),
    });
  }

  return parsedMatches;
};

const parseHybridSearchMatchedSourceContentChunk = (
  match: Record<string, unknown>,
): SearchChunkContextEntry | undefined => {
  const id =
    typeof match.id === "string"
      ? match.id
      : typeof match.sourceContentEntityId === "string"
        ? match.sourceContentEntityId
        : typeof match.source_content_entity_id === "string"
          ? match.source_content_entity_id
          : undefined;
  const type =
    typeof match.type === "string" && match.type.length > 0
      ? match.type
      : undefined;
  const text =
    typeof match.text === "string" && match.text.length > 0
      ? match.text
      : undefined;
  const metadata =
    match.metadata != null && typeof match.metadata === "object"
      ? (match.metadata as CommonJson)
      : undefined;
  const metadataRecord =
    metadata != null && typeof metadata === "object"
      ? (metadata as Record<string, unknown>)
      : undefined;
  const index =
    typeof match.index === "number"
      ? match.index
      : typeof metadataRecord?.index === "number"
        ? metadataRecord.index
        : text != null && metadata != null
          ? 0
          : undefined;

  if (
    id == null ||
    index == null ||
    type == null ||
    text == null ||
    metadata == null
  ) {
    return undefined;
  }

  return {
    id,
    index,
    type,
    text,
    metadata,
  };
};
