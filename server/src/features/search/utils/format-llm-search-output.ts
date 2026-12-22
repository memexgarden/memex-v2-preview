import { clusterTranscript } from "@app/common/features/youtube/utils/cluster-transcript";
import type {
  AnnotationEntity,
  ChatThreadEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import type { TranscriptSegment } from "@app/common/features/youtube/types";
import type {
  ReferencesByResultId,
  SearchContentLlmReadyResult,
} from "@app/common/features/cloud-functions/services/types";
import { extractTextFromHtml } from "@app/common/utils/html-utils";
import { extractChatThreadEmbeddingTexts } from "../extractors/shared/chat";
import type { CanonicalChunkSpec } from "../indexing/shared/canonical-chunks";
import {
  TRANSCRIPT_CHUNK_ROLES,
  IMAGE_DESCRIPTION_CHUNK_ROLES,
  buildImageDescription,
  buildCompactMediaEntries,
} from "./llm-output-media";
import {
  dedupeStrings,
  type MaybeContentEntity,
  toTrimmedString,
  getEntityRecord,
  resolveCreatedAt,
} from "./llm-output-fields";
import { buildAnnotationYaml } from "./llm-output-annotation";
import { getNonReplyReferenceIds } from "./search-result-references";

const TITLE_CHUNK_ROLES = new Set(["title"]);

const CONTENT_CHUNK_ROLES_TO_SKIP = new Set([
  ...TRANSCRIPT_CHUNK_ROLES,
  ...IMAGE_DESCRIPTION_CHUNK_ROLES,
  ...TITLE_CHUNK_ROLES,
]);

function formatWebMarkdown(chunks: CanonicalChunkSpec[]): string {
  const markdownChunks = dedupeStrings(
    chunks.map((chunk) => {
      const text = chunk.text.trim();
      if (text.length === 0) {
        return "";
      }

      switch (chunk.elementType) {
        case "header1":
          return `# ${text}`;
        case "header2":
          return `## ${text}`;
        case "header3":
          return `### ${text}`;
        case "header4":
          return `#### ${text}`;
        case "header5":
          return `##### ${text}`;
        case "header6":
          return `###### ${text}`;
        case "blockquote":
          return text
            .split("\n")
            .map((line) => `> ${line}`)
            .join("\n");
        case "code":
          return ["```", text, "```"].join("\n");
        default:
          return text;
      }
    }),
  );

  return markdownChunks.join("\n\n");
}

function buildTitle(entity: MaybeContentEntity): string | undefined {
  const title = dedupeStrings([
    toTrimmedString(entity.title),
    toTrimmedString(getEntityRecord(entity).title),
  ])[0];

  return title || undefined;
}

function buildCanonicalContentText(
  entity: MaybeContentEntity,
  chunks: CanonicalChunkSpec[],
): string | undefined {
  if (entity.type === "web" || entity.type === "pdf") {
    const markdown = formatWebMarkdown(chunks);
    if (markdown.length > 0) {
      return markdown;
    }

    if (typeof entity.html === "string" && entity.html.trim().length > 0) {
      return extractTextFromHtml(entity.html);
    }
  }

  if (entity.type === "chatThread") {
    const messages = extractChatThreadEmbeddingTexts(
      (entity as ChatThreadEntity).messages ?? [],
    );

    if (messages.length > 0) {
      return messages
        .map((message, index) => `Message ${index + 1}: ${message}`)
        .join("\n\n");
    }
  }

  const chunkText = dedupeStrings(
    chunks
      .filter((chunk) => !CONTENT_CHUNK_ROLES_TO_SKIP.has(chunk.chunkRole))
      .map((chunk) => chunk.text),
  ).join("\n\n");

  if (chunkText.length > 0) {
    return chunkText;
  }

  const directText = dedupeStrings([
    toTrimmedString(entity.text),
    toTrimmedString(entity.description),
    toTrimmedString(getEntityRecord(entity).title),
  ]).join("\n\n");

  return directText || undefined;
}

function buildCompactText(params: {
  entity: MaybeContentEntity;
  chunks: CanonicalChunkSpec[];
  annotationText?: string;
}): string {
  if (params.annotationText != null) {
    return params.annotationText;
  }

  const canonicalText = buildCanonicalContentText(params.entity, params.chunks);
  if (canonicalText) {
    return canonicalText;
  }

  const imageDescription = buildImageDescription(params.entity, params.chunks);
  if (imageDescription) {
    return imageDescription;
  }

  return buildTitle(params.entity) ?? "";
}

export function formatLlmReadyEntity(params: {
  entity: MaybeContentEntity;
  url: string;
  entityById: Map<string, ContentEntity>;
  referencesByResultId: ReferencesByResultId;
}): SearchContentLlmReadyResult {
  const result: SearchContentLlmReadyResult = {
    contentEntityId: params.entity.id,
    type: params.entity.type,
    url: params.url,
    createdAt: resolveCreatedAt(params.entity.created_at),
    text: "",
  };
  const title = buildTitle(params.entity);
  if (title) {
    result.title = title;
  }

  if (params.entity.type === "annotation") {
    result.text = buildAnnotationYaml({
      annotation: params.entity as AnnotationEntity,
      resolvedReferenceIds: getNonReplyReferenceIds(
        params.referencesByResultId[params.entity.id]?.contentEntityIds,
      ),
      entityById: params.entityById,
      referencesByResultId: params.referencesByResultId,
    });
  }

  return result;
}

export function formatLlmReadyContent(params: {
  entity: MaybeContentEntity;
  chunks: CanonicalChunkSpec[];
  transcriptChunks?: string[];
  fetchedTranscript?: TranscriptSegment[];
}): Pick<SearchContentLlmReadyResult, "text" | "media"> {
  const transcriptChunks =
    params.transcriptChunks ??
    (params.fetchedTranscript?.length
      ? dedupeStrings(
          clusterTranscript({
            transcript: params.fetchedTranscript.map((segment) => ({
              ...segment,
              start: segment.start ?? segment.offset ?? 0,
            })),
            minDuration: 25,
            maxDuration: 40,
          }).map((segment) => segment.text),
        )
      : undefined);
  const text = buildCompactText(params);
  const media = buildCompactMediaEntries({
    entity: params.entity,
    chunks: params.chunks,
    transcriptChunks,
  });
  return { text, ...(media ? { media } : {}) };
}
