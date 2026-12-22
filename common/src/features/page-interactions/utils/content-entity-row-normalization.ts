import type {
  AnnotationEntity,
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { CommonJson } from "@app/common/storage/database-client-types";
import { decodeHTML } from "@app/common/utils/html-utils";
import { normalizeWebContentEntity } from "@app/common/features/page-interactions/utils/normalize-web-content-entity";
import { mapTimestamps } from "@app/common/storage/database-helpers";
import type { JSONContent } from "@app/common/types/tiptap-json-content";

export const asRecord = (value: CommonJson | null | undefined) =>
  value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const stripHeavyReferencePayloadFields = (
  row: LightweightContentEntityRow,
): Record<string, unknown> => {
  const output = { ...asRecord(row.metadata) };
  delete output.html;
  if (row.type !== "annotation") delete output.content;
  delete output.transcript;
  delete output.transcripts;
  delete output.reference_content_ids;

  if (Array.isArray(output.media)) {
    output.media = output.media.map((entry) => {
      if (entry == null || typeof entry !== "object" || Array.isArray(entry)) {
        return entry;
      }
      const mediaEntry = { ...(entry as Record<string, unknown>) };
      delete mediaEntry.transcript;
      delete mediaEntry.transcripts;
      return mediaEntry;
    });
  }

  return output;
};

const TITLE_METADATA_FIELDS_BY_CONTENT_TYPE: Partial<
  Record<ContentEntity["type"], readonly string[]>
> = {
  web: ["title"],
  chatgpt: ["title"],
  claude: ["title"],
  pdf: ["title"],
  image: ["source_title"],
  twitter: ["title"],
  instagram: ["caption", "author_name", "author_handle"],
  instagramProfile: ["author_name", "author_handle"],
  linkedinCompany: ["title", "name"],
  substackPublication: ["title"],
  youtubeChannel: ["title"],
  youtube: ["title", "channel_title"],
  youtubeShorts: ["title", "channel_title"],
  rumble: ["title", "author_name"],
  rumbleChannel: ["title"],
  book: ["title", "subtitle"],
  audiobook: ["title", "subtitle"],
  reddit: ["title"],
  subreddit: ["title"],
  chatThread: ["title"],
};

const decodeStoredTitleField = (value: unknown): unknown => {
  if (typeof value !== "string") {
    return value;
  }

  const decoded = decodeHTML(value);
  return decoded.length > 0 ? decoded : value;
};

export const normalizeStoredContentEntityTitleFields = (
  type: ContentEntity["type"],
  metadata: Record<string, unknown>,
): Record<string, unknown> => {
  const titleFields = TITLE_METADATA_FIELDS_BY_CONTENT_TYPE[type];
  if (!titleFields) {
    return metadata;
  }

  const normalized = { ...metadata };
  for (const field of titleFields) {
    if (field in normalized) {
      normalized[field] = decodeStoredTitleField(normalized[field]);
    }
  }
  return normalized;
};

const toEpochMilliseconds = (value: string | null): number => {
  if (!value) {
    return 0;
  }

  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : 0;
};

export const buildLightweightContentEntity = (
  row: LightweightContentEntityRow,
  targetEntity?: ContentEntity,
): ContentEntity => {
  const payload: Record<string, unknown> &
    Pick<ContentEntity, "id" | "type"> & {
      target_id?: string;
      target_entity?: ContentEntity;
    } = {
    ...stripHeavyReferencePayloadFields(row),
    status: row.lifecycle_status ?? undefined,
    id: row.id,
    type: row.type,
    user_id: row.user_id ?? undefined,
    external_id: row.external_id ?? undefined,
    created_at: toEpochMilliseconds(row.created_at),
    updated_at: toEpochMilliseconds(row.updated_at),
    tag_ids: [],
  };

  if (row.type === "selector" && targetEntity) {
    payload.target_id = targetEntity.id;
    payload.target_entity = targetEntity;
  }

  return normalizeContentEntityForUi(payload as unknown as ContentEntity);
};

export interface LightweightContentEntityRow {
  id: string;
  type: ContentEntity["type"];
  user_id: string | null;
  external_id: string | null;
  metadata: CommonJson | null;
  lifecycle_status: string | null;
  created_at: string | null;
  updated_at: string | null;
}

interface JoinedContentEntityLookupRow {
  id: string;
  type: ContentEntity["type"];
  user_id: string | null;
  external_id: string | null;
  metadata: CommonJson | null;
  lifecycle_status: string | null;
  updated_at: string | null;
}

export interface UserLibraryContentLookupRow {
  id: string;
  user_id: string;
  content_id: string;
  created_at: string | null;
  content_entities:
    JoinedContentEntityLookupRow | JoinedContentEntityLookupRow[] | null;
}

export const toCommonJson = (value: unknown): CommonJson => value as CommonJson;

const isContentEntityLike = (value: unknown): value is ContentEntity => {
  if (!value || typeof value !== "object") {
    return false;
  }
  const maybeEntity = value as { id?: unknown; type?: unknown };
  return (
    typeof maybeEntity.id === "string" && typeof maybeEntity.type === "string"
  );
};

const getJoinedContentId = (value: unknown): string | undefined => {
  if (!value) return undefined;
  if (Array.isArray(value)) {
    const first = value[0];
    if (first && typeof first === "object" && "content_id" in first) {
      const contentId = (first as { content_id?: unknown }).content_id;
      return typeof contentId === "string" ? contentId : undefined;
    }
    return undefined;
  }
  if (typeof value === "object" && "content_id" in value) {
    const contentId = (value as { content_id?: unknown }).content_id;
    return typeof contentId === "string" ? contentId : undefined;
  }
  return undefined;
};

const getJoinedContentEntityLookupRow = (
  value: UserLibraryContentLookupRow["content_entities"],
): JoinedContentEntityLookupRow | undefined => {
  if (!value) {
    return undefined;
  }

  if (Array.isArray(value)) {
    return value[0] ?? undefined;
  }

  return value;
};

export type NormalizeContentEntityOptions = {
  includeHtml?: boolean;
  includeFullText?: boolean;
  includeSelectors?: boolean;
};

const asRecordValue = (value: unknown): Record<string, unknown> | undefined =>
  value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const getStoredAnnotationContent = (
  annotation: AnnotationEntity & { metadata?: unknown },
): unknown => {
  const metadata = asRecordValue(annotation.metadata);
  return metadata ? metadata.content : annotation.content;
};

export const normalizeStoredAnnotationContent = (
  value: unknown,
  annotationId: string,
): JSONContent => {
  const contentObj = asRecordValue(value);
  if (!contentObj) {
    throw new Error(
      `Annotation content missing from storage payload for ${annotationId}`,
    );
  }
  if (
    typeof contentObj.type !== "string" ||
    contentObj.type.trim().length === 0
  ) {
    throw new Error(
      `Annotation content type missing from storage payload for ${annotationId}`,
    );
  }
  if (!Array.isArray(contentObj.content)) {
    throw new Error(
      `Annotation content blocks missing from storage payload for ${annotationId}`,
    );
  }

  return {
    ...contentObj,
    type: contentObj.type,
    content: contentObj.content,
  } as JSONContent;
};

export const asContentEntity = (
  value: CommonJson,
  options: NormalizeContentEntityOptions = {},
): ContentEntity | null =>
  isContentEntityLike(value)
    ? normalizeContentEntityForUi(value as ContentEntity, options)
    : null;

export const normalizeContentEntityForUi = (
  entity: ContentEntity,
  options: NormalizeContentEntityOptions = {},
): ContentEntity => {
  const {
    content_id: legacyContentEntityId,
    userLibraryId: _userLibraryId,
    ...entityWithCanonicalId
  } = entity as ContentEntity & {
    content_id?: unknown;
    userLibraryId?: unknown;
  };
  const canonicalId =
    typeof legacyContentEntityId === "string" &&
    legacyContentEntityId.trim().length > 0
      ? legacyContentEntityId
      : entity.id;
  const entityWithLibraryId = {
    ...entityWithCanonicalId,
    id: canonicalId,
  } as ContentEntity;

  if (
    entityWithLibraryId.type === "web" ||
    entityWithLibraryId.type === "substack" ||
    entityWithLibraryId.type === "chatgpt" ||
    entityWithLibraryId.type === "claude"
  ) {
    return normalizeWebContentEntity(entityWithLibraryId, options);
  }

  if (entityWithLibraryId.type === "selector") {
    const selector = { ...(entityWithLibraryId as SelectorEntity) };
    if (selector.target_entity) {
      selector.target_entity = normalizeContentEntityForUi(
        selector.target_entity,
        options,
      );
    }
    return selector as ContentEntity;
  }

  if (entityWithLibraryId.type !== "annotation") {
    return entityWithLibraryId;
  }

  const annotation = entityWithLibraryId as AnnotationEntity & {
    metadata?: unknown;
  };
  const rawContent = getStoredAnnotationContent(annotation);
  const {
    reference_content_ids: _legacyReferenceContentIds,
    metadata: _storageMetadata,
    ...rest
  } = annotation;
  return {
    ...rest,
    content: normalizeStoredAnnotationContent(rawContent, annotation.id),
  };
};

export const buildContentEntityFromLibraryLookupRow = (
  row: UserLibraryContentLookupRow,
  tagIds: string[],
  tagRatings: Record<string, number | null>,
  options: NormalizeContentEntityOptions = {},
): ContentEntity | undefined => {
  const joinedContent = getJoinedContentEntityLookupRow(row.content_entities);
  if (!joinedContent) {
    return undefined;
  }

  const metadata =
    joinedContent.metadata != null && typeof joinedContent.metadata === "object"
      ? (joinedContent.metadata as Record<string, unknown>)
      : {};

  const payload = toCommonJson({
    ...metadata,
    status: joinedContent.lifecycle_status ?? undefined,
    id: row.content_id,
    type: joinedContent.type,
    user_id: row.user_id ?? joinedContent.user_id ?? undefined,
    external_id: joinedContent.external_id ?? undefined,
    tag_ids: tagIds,
    tag_ratings: tagRatings,
    created_at: mapTimestamps(row).created_at,
    updated_at: mapTimestamps(joinedContent).updated_at,
  });

  return asContentEntity(payload, options) ?? undefined;
};
