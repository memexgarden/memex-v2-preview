import {
  type AnnotationEntity,
  type ContentEntity,
  type SelectorEntity,
  type TagEntity,
  type TweetContentEntity,
  getContentEntityReferenceIds,
  toContentEntityReferences,
} from "@app/common/features/page-interactions/types";
import { getContentEntityUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { getPublicImageUrl } from "@app/common/features/image-support/utils/image-url";
import { buildSharedReadPath } from "@app/common/features/core/utils/content/shared-link-url";
import { mediaEntryHasTranscript } from "@app/common/features/content-bodies/types";
import type { SearchResultEntity } from "@/features/search/types";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import type { ClipboardServiceInterface } from "@/features/ui-environment/services/types";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { renderMarkdownTemplate } from "@/features/obsidian/utils/render-markdown-template";
import {
  getResultTemplateSetting,
  isResultTemplateContentType,
  type ResultTemplateMetadata,
  type ResultTemplateSettings,
} from "@app/common/features/result-templates/types";
import {
  getContentSummary,
  getMediaTranscript,
} from "./result-card-media-text";
import {
  type MemexResultCardReferences,
  getContentEntityFromCache,
  resolveResultCardReferenceRootEntity,
  trimNonEmptyString,
} from "./result-card-references";
import { renderAnnotationContentAsMarkdown } from "./annotation-markdown";

export const MEMEX_RESULT_CARD_CODE_BLOCK_LANGUAGE = "memex-card";
export { MEMEX_RESULT_CARD_DRAG_MIME_TYPE } from "@/features/core/utils/obsidian-result-card-contract";

export type MemexResultCardSnippet =
  | string
  | {
      text: string;
      offset: number;
    };

export interface ObsidianEditorPosition {
  line: number;
  ch: number;
}

export interface MemexResultCardPayload {
  v: 1;
  kind: "memex-result-card";
  entity: SearchResultEntity;
  snippets?: MemexResultCardSnippet[];
  tagEntities?: TagEntity[];
  relatedContentEntities?: ContentEntity[];
}

export interface MemexResultCardTransferData {
  payload: MemexResultCardPayload;
  codeBlock: string;
  markdown: string;
  plainText: string;
  templateMetadata: ResultTemplateMetadata;
}

export type ResultCardCopyHydrationField = "transcript" | "fullMetadata";

export interface ResultCardCopyHydrationRequest {
  contentIds: string[];
  fields: ResultCardCopyHydrationField[];
}

// Template placeholders that render the transcript: `{{transcript}}`, or the
// media list, which holds each video's transcript.
const TRANSCRIPT_TEMPLATE_PLACEHOLDER_PATTERN =
  /{{\s*(?:metadata\.)?(?:transcript|media)(?:[.\s]|}})/;

function resultTemplateUsesTranscript(
  entity: SearchResultEntity,
  resultTemplateSettings: ResultTemplateSettings,
): boolean {
  if (!isResultTemplateContentType(entity.type)) {
    return false;
  }
  const setting = getResultTemplateSetting(resultTemplateSettings, entity.type);
  return (
    setting.mode === "custom" &&
    TRANSCRIPT_TEMPLATE_PLACEHOLDER_PATTERN.test(setting.template)
  );
}

const RESULT_CARD_COPY_HYDRATION_FIELDS: ReadonlyArray<{
  field: ResultCardCopyHydrationField;
  isMissing: (
    entity: SearchResultEntity,
    resultTemplateSettings: ResultTemplateSettings,
  ) => boolean;
}> = [
  {
    // Transcripts are stored apart from the entity and only loaded when
    // the content type's template renders them.
    field: "transcript",
    isMissing: (entity, resultTemplateSettings) => {
      const media = (entity as ContentEntity & { media?: unknown }).media;
      return (
        resultTemplateUsesTranscript(entity, resultTemplateSettings) &&
        Array.isArray(media) &&
        media.some(
          (mediaEntry) =>
            typeof mediaEntry === "object" &&
            mediaEntry != null &&
            "type" in mediaEntry &&
            mediaEntry.type === "video" &&
            mediaEntryHasTranscript(mediaEntry),
        ) &&
        getMediaTranscript(entity) == null
      );
    },
  },
  {
    // Search results carry trimmed metadata (no summary outside YouTube,
    // no abstract outside PDFs). Templates may read any field, so a copy
    // always loads the stored entity.
    field: "fullMetadata",
    isMissing: () => true,
  },
];

export async function hydrateResultCardEntitiesForCopy(params: {
  entities: SearchResultEntity[];
  resultTemplateSettings: ResultTemplateSettings;
  loadEntities: (
    request: ResultCardCopyHydrationRequest,
  ) => Promise<ContentEntity[]>;
}): Promise<SearchResultEntity[]> {
  const requestGroups = new Map<
    string,
    {
      contentIds: string[];
      fields: ResultCardCopyHydrationField[];
    }
  >();

  for (const entity of params.entities) {
    const fields = RESULT_CARD_COPY_HYDRATION_FIELDS.filter(({ isMissing }) =>
      isMissing(entity, params.resultTemplateSettings),
    ).map(({ field }) => field);
    if (fields.length === 0) {
      continue;
    }

    const key = fields.join(",");
    const group = requestGroups.get(key);
    if (group) {
      group.contentIds.push(entity.id);
    } else {
      requestGroups.set(key, { contentIds: [entity.id], fields });
    }
  }

  if (requestGroups.size === 0) {
    return params.entities;
  }

  const hydratedEntities = (
    await Promise.all(
      [...requestGroups.values()].map((request) =>
        params.loadEntities(request),
      ),
    )
  ).flat();
  const hydratedEntitiesById = new Map(
    hydratedEntities.map((entity) => [entity.id, entity]),
  );

  return params.entities.map((entity) => {
    const hydratedEntity = hydratedEntitiesById.get(entity.id);
    return hydratedEntity == null
      ? entity
      : ({ ...entity, ...hydratedEntity } as SearchResultEntity);
  });
}

function getTweetQuoteTweetContentId(entity: ContentEntity): string | null {
  if (entity.type !== "twitter") {
    return null;
  }

  return trimNonEmptyString((entity as TweetContentEntity).quote_tweet);
}

function stripSearchMetadataFromEntity(
  entity: SearchResultEntity,
): SearchResultEntity {
  const {
    searchChunkContext: _searchChunkContext,
    searchChunkMatches: _searchChunkMatches,
    ...originalEntity
  } = entity;

  return originalEntity;
}

function withResolvedEntityUrl<T extends ContentEntity>(
  entity: T,
  resolvedUrl?: string | null,
): T {
  const normalizedUrl = trimNonEmptyString(resolvedUrl);
  if (!normalizedUrl) {
    return entity;
  }

  return {
    ...entity,
    url: normalizedUrl,
  } as T;
}

function getOptionalEntityTitle(entity: ContentEntity): string | null {
  return "title" in entity ? trimNonEmptyString(entity.title) : null;
}

function buildMinimalReferenceRootEntity(params: {
  entity: ContentEntity;
  resolvedUrl?: string | null;
}): ContentEntity {
  const title = getOptionalEntityTitle(params.entity);
  const resolvedUrl =
    trimNonEmptyString(params.resolvedUrl) ??
    trimNonEmptyString(params.entity.url);

  return {
    id: params.entity.id,
    type: params.entity.type,
    ...(title ? { title } : {}),
    ...(resolvedUrl ? { url: resolvedUrl } : {}),
  } as ContentEntity;
}

function sanitizeRelatedContentEntityForPayload(params: {
  relatedEntity: ContentEntity;
  rootReferenceEntity: ContentEntity | null;
  runtimeConfig: ImageUrlRuntimeConfig;
  contentEntitiesById: Record<string, ContentEntity>;
  referencesByContentEntityId?: Record<
    string,
    MemexResultCardReferences | undefined
  >;
  userId?: string;
}): ContentEntity {
  const relatedEntityWithResolvedUrl = withResolvedEntityUrl(
    params.relatedEntity,
    resolveMemexResultCardEntityUrl({
      entity: params.relatedEntity,
      runtimeConfig: params.runtimeConfig,
      userId: params.userId,
      contentEntitiesById: params.contentEntitiesById,
      referencesByContentEntityId: params.referencesByContentEntityId,
    }),
  );

  if (relatedEntityWithResolvedUrl.type !== "selector") {
    return relatedEntityWithResolvedUrl;
  }

  const selectorEntity = {
    ...(relatedEntityWithResolvedUrl as SelectorEntity),
  };
  const selectorRootEntity = resolveResultCardReferenceRootEntity({
    entity: selectorEntity,
    contentEntitiesById: params.contentEntitiesById,
    referencesByContentEntityId: params.referencesByContentEntityId,
  });

  if (
    !selectorRootEntity ||
    selectorRootEntity.id === params.rootReferenceEntity?.id
  ) {
    delete selectorEntity.target_entity;
    return selectorEntity;
  }

  selectorEntity.target_entity = buildMinimalReferenceRootEntity({
    entity: selectorRootEntity,
    resolvedUrl: resolveMemexResultCardEntityUrl({
      entity: selectorRootEntity,
      runtimeConfig: params.runtimeConfig,
      userId: params.userId,
      contentEntitiesById: params.contentEntitiesById,
      referencesByContentEntityId: params.referencesByContentEntityId,
    }),
  });

  return selectorEntity;
}

export function buildMemexResultCardPayload(params: {
  entity: SearchResultEntity;
  snippets?: MemexResultCardSnippet[];
  tagEntities?: TagEntity[];
  relatedContentEntities?: ContentEntity[];
  resolvedEntityUrl?: string | null;
}): MemexResultCardPayload {
  return {
    v: 1,
    kind: "memex-result-card",
    // Obsidian drops should render the saved card, not the transient
    // chunk-match state attached by search responses.
    entity: withResolvedEntityUrl(
      stripSearchMetadataFromEntity(params.entity),
      params.resolvedEntityUrl,
    ),
    snippets: params.snippets?.length ? params.snippets : undefined,
    tagEntities: params.tagEntities?.length ? params.tagEntities : undefined,
    relatedContentEntities: params.relatedContentEntities?.length
      ? params.relatedContentEntities
      : undefined,
  };
}

export function serializeMemexResultCardPayload(
  payload: MemexResultCardPayload,
): string {
  return JSON.stringify(payload, null, 2);
}

export function serializeMemexResultCardCodeBlock(
  payload: MemexResultCardPayload,
): string {
  return [
    `\`\`\`${MEMEX_RESULT_CARD_CODE_BLOCK_LANGUAGE}`,
    serializeMemexResultCardPayload(payload),
    "```",
  ].join("\n");
}

function resolveMemexResultCardEntityUrl(params: {
  entity: ContentEntity;
  runtimeConfig: ImageUrlRuntimeConfig;
  userId?: string;
  contentEntitiesById: Record<string, ContentEntity>;
  referencesByContentEntityId?: Record<
    string,
    MemexResultCardReferences | undefined
  >;
}): string | null {
  return (
    getContentEntityUrl(params.entity, params.runtimeConfig, {
      userId: params.userId,
      getPublicImageUrl,
      getParentEntity: (id) => params.contentEntitiesById[id],
      getRelatedContentIds: (id) =>
        getContentEntityReferenceIds(
          params.referencesByContentEntityId?.[id]?.contentEntityIds,
        ),
    }) ?? null
  );
}

export function buildObsidianResultCardTransferData(
  params: {
    entity: SearchResultEntity;
    snippets?: MemexResultCardSnippet[];
    userId?: string;
    tagEntitiesById: Record<string, TagEntity>;
    contentEntitiesById: Record<string, ContentEntity>;
    referencesByContentEntityId?: Record<
      string,
      MemexResultCardReferences | undefined
    >;
    resultTemplateSettings?: ResultTemplateSettings;
  },
  runtimeConfig: ImageUrlRuntimeConfig = createAppRuntimeConfig(),
): MemexResultCardTransferData {
  const tagEntities = (params.entity.tag_ids ?? [])
    .map((tagId) => params.tagEntitiesById[tagId])
    .filter((tag): tag is TagEntity => tag != null);
  const referencedContentIds = getContentEntityReferenceIds(
    params.referencesByContentEntityId?.[params.entity.id]?.contentEntityIds,
  );
  const rootQuoteTweetContentId = getTweetQuoteTweetContentId(params.entity);
  const quoteTweetContentIds =
    rootQuoteTweetContentId &&
    getContentEntityFromCache({
      contentEntitiesById: params.contentEntitiesById,
      id: rootQuoteTweetContentId,
    })
      ? [rootQuoteTweetContentId]
      : [];
  const relatedContentIds = Array.from(
    new Set([...referencedContentIds, ...quoteTweetContentIds]),
  );
  const rootReferenceEntity = resolveResultCardReferenceRootEntity({
    entity: params.entity,
    contentEntitiesById: params.contentEntitiesById,
    referencesByContentEntityId: params.referencesByContentEntityId,
  });
  const relatedContentEntities = relatedContentIds
    .map((contentId) =>
      getContentEntityFromCache({
        contentEntitiesById: params.contentEntitiesById,
        id: contentId,
      }),
    )
    .filter(
      (relatedEntity): relatedEntity is ContentEntity => relatedEntity != null,
    )
    .map((relatedEntity) =>
      sanitizeRelatedContentEntityForPayload({
        relatedEntity,
        rootReferenceEntity,
        runtimeConfig,
        userId: params.userId,
        contentEntitiesById: params.contentEntitiesById,
        referencesByContentEntityId: params.referencesByContentEntityId,
      }),
    );
  const payload = buildMemexResultCardPayload({
    entity: params.entity,
    snippets: params.snippets,
    tagEntities,
    relatedContentEntities,
    resolvedEntityUrl: resolveMemexResultCardEntityUrl({
      entity: params.entity,
      runtimeConfig,
      userId: params.userId,
      contentEntitiesById: params.contentEntitiesById,
      referencesByContentEntityId: params.referencesByContentEntityId,
    }),
  });
  const contentEntitiesById = {
    ...Object.fromEntries(
      relatedContentEntities.map((relatedEntity) => [
        relatedEntity.id,
        relatedEntity,
      ]),
    ),
    [payload.entity.id]: payload.entity,
  };
  const plainText =
    resolveMemexResultCardEntityUrl({
      entity: payload.entity,
      runtimeConfig,
      userId: params.userId,
      contentEntitiesById,
      referencesByContentEntityId: {
        [payload.entity.id]: {
          contentEntityIds: toContentEntityReferences(
            relatedContentEntities.map((relatedEntity) => relatedEntity.id),
          ),
          tagIds: [],
        },
      },
    }) ??
    ("title" in payload.entity
      ? trimNonEmptyString(payload.entity.title)
      : null) ??
    payload.entity.id;
  const codeBlock = serializeMemexResultCardCodeBlock(payload);
  const templateMetadata = buildObsidianResultTemplateMetadata(payload, {
    runtimeConfig,
    userId: params.userId,
    contentEntitiesById: params.contentEntitiesById,
    referencesByContentEntityId: params.referencesByContentEntityId,
  });
  const contentType = isResultTemplateContentType(payload.entity.type)
    ? payload.entity.type
    : null;
  const resultTemplateSetting =
    contentType != null
      ? getResultTemplateSetting(
          params.resultTemplateSettings ?? {},
          contentType,
        )
      : null;
  const customMarkdown =
    resultTemplateSetting?.mode === "custom" &&
    resultTemplateSetting.template.trim().length > 0
      ? renderMarkdownTemplate(resultTemplateSetting.template, templateMetadata)
      : null;
  const markdown = customMarkdown ?? codeBlock;

  return {
    payload,
    codeBlock,
    markdown,
    plainText: customMarkdown ?? plainText,
    templateMetadata,
  };
}

function buildObsidianResultTemplateMetadata(
  payload: MemexResultCardPayload,
  context: {
    runtimeConfig: ImageUrlRuntimeConfig;
    userId?: string;
    contentEntitiesById: Record<string, ContentEntity>;
    referencesByContentEntityId?: Record<
      string,
      MemexResultCardReferences | undefined
    >;
  },
): ResultTemplateMetadata {
  const annotationParentUrl =
    payload.entity.type === "annotation"
      ? trimNonEmptyString(
          (payload.entity as AnnotationEntity & { url?: string }).url,
        )
      : null;
  const annotationMarkdown =
    payload.entity.type === "annotation"
      ? renderAnnotationContentAsMarkdown({
          content: (payload.entity as AnnotationEntity).content,
          ...context,
        })
      : null;
  const mediaTranscript = getMediaTranscript(payload.entity);
  const summary = getContentSummary(payload.entity);

  return {
    ...payload.entity,
    ...(annotationMarkdown ? { text: annotationMarkdown } : {}),
    ...(mediaTranscript ? { transcript: mediaTranscript } : {}),
    ...(summary ? { summary } : {}),
    content_id: payload.entity.id,
    content_type: payload.entity.type,
    share_url: getMemexUrl(
      buildSharedReadPath({ contentId: payload.entity.id }),
    ),
    ...(annotationParentUrl ? { parent_url: annotationParentUrl } : {}),
    tags: payload.tagEntities?.map((tag) => tag.name) ?? [],
    tag_entities: payload.tagEntities ?? [],
    related_content_entities: payload.relatedContentEntities ?? [],
    snippets: payload.snippets ?? [],
  };
}

export function formatDroppedMemexResultCardCodeBlock(source: string): string {
  return `${source.trimEnd()}\n\n`;
}

export function getEditorPositionAfterInsertedText(
  start: ObsidianEditorPosition,
  insertedText: string,
): ObsidianEditorPosition {
  const lines = insertedText.split("\n");
  if (lines.length === 1) {
    return {
      line: start.line,
      ch: start.ch + insertedText.length,
    };
  }

  return {
    line: start.line + lines.length - 1,
    ch: lines.at(-1)?.length ?? 0,
  };
}

function isResultCardEntity(value: unknown): value is ContentEntity {
  if (value == null || typeof value !== "object") {
    return false;
  }
  const entity = value as { id?: unknown; type?: unknown };
  return typeof entity.id === "string" && typeof entity.type === "string";
}

export function parseMemexResultCardPayload(
  source: string,
): MemexResultCardPayload | null {
  const trimmedSource = source.trim();
  if (trimmedSource.length === 0) {
    return null;
  }

  try {
    const parsed = JSON.parse(trimmedSource) as Partial<MemexResultCardPayload>;
    if (
      parsed?.v !== 1 ||
      parsed.kind !== "memex-result-card" ||
      !isResultCardEntity(parsed.entity) ||
      (Array.isArray(parsed.relatedContentEntities) &&
        !parsed.relatedContentEntities.every(isResultCardEntity))
    ) {
      return null;
    }

    return {
      v: 1,
      kind: "memex-result-card",
      entity: parsed.entity as SearchResultEntity,
      snippets: Array.isArray(parsed.snippets)
        ? (parsed.snippets as MemexResultCardSnippet[])
        : undefined,
      tagEntities: Array.isArray(parsed.tagEntities)
        ? (parsed.tagEntities as TagEntity[])
        : undefined,
      relatedContentEntities: Array.isArray(parsed.relatedContentEntities)
        ? parsed.relatedContentEntities
        : undefined,
    };
  } catch {
    return null;
  }
}

export async function copyMemexResultCardToClipboard(
  payload: MemexResultCardPayload,
  clipboardService: ClipboardServiceInterface,
): Promise<void> {
  const codeBlock = serializeMemexResultCardCodeBlock(payload);
  await clipboardService.copyText(codeBlock, {
    selectionFallback: "after-api-unavailable",
  });
}
