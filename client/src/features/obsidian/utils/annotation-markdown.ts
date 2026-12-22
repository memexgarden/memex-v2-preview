import {
  type ContentEntity,
  type SelectorEntity,
  getContentEntityReferenceIds,
} from "@app/common/features/page-interactions/types";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import { getReferencedContentEntityUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { getPublicImageUrl } from "@app/common/features/image-support/utils/image-url";
import { formatSecondsToHHMMSS } from "@app/common/features/core/utils/format-time";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import {
  type MemexResultCardReferences,
  getContentEntityFromCache,
  resolveResultCardReferenceRootEntity,
  trimNonEmptyString,
} from "./result-card-references";

export function renderAnnotationContentAsMarkdown(params: {
  content: JSONContent;
  runtimeConfig: ImageUrlRuntimeConfig;
  userId?: string;
  contentEntitiesById: Record<string, ContentEntity>;
  referencesByContentEntityId?: Record<
    string,
    MemexResultCardReferences | undefined
  >;
}): string {
  const renderNode = (
    node: JSONContent,
    isInsideList = false,
    isInlineContext = false,
  ): string => {
    if (node.type === "text") {
      return node.text ?? "";
    }
    if (node.type === "hardBreak") {
      return "\n";
    }
    if (
      node.type === "mention" ||
      node.type === "memex-reference" ||
      node.type === "memex-inline-reference" ||
      node.type === "memex-block-reference"
    ) {
      const reference = renderAnnotationReferenceAsMarkdown(node.attrs, params);
      const isBlockReference =
        node.type === "memex-block-reference" ||
        (node.type === "memex-reference" && !isInlineContext);
      return isBlockReference ? `${reference}\n\n` : reference;
    }
    if (node.type === "paragraph") {
      const paragraph = (node.content ?? [])
        .map((child) => renderNode(child, isInsideList, true))
        .join("");
      return isInsideList ? paragraph : `${paragraph}\n\n`;
    }
    if (node.type === "heading") {
      const level =
        typeof node.attrs?.level === "number" ? node.attrs.level : 1;
      const heading = (node.content ?? [])
        .map((child) => renderNode(child, false, true))
        .join("");
      return `${"#".repeat(level)} ${heading}\n\n`;
    }
    if (node.type === "bulletList" || node.type === "orderedList") {
      const isOrdered = node.type === "orderedList";
      const list = (node.content ?? [])
        .map((item, index) => {
          const prefix = isOrdered ? `${index + 1}. ` : "* ";
          const body = (item.content ?? [])
            .map((child) => renderNode(child, true, true))
            .join("")
            .trimEnd();
          return `${prefix}${body.replace(/\n/g, "\n  ")}`;
        })
        .join("\n");
      return `${list}\n\n`;
    }

    return (node.content ?? [])
      .map((child) => renderNode(child, isInsideList, false))
      .join("");
  };

  return renderNode(params.content)
    .trim()
    .replace(/\n{3,}/g, "\n\n");
}

function renderAnnotationReferenceAsMarkdown(
  attrs: Record<string, unknown> | undefined,
  context: {
    runtimeConfig: ImageUrlRuntimeConfig;
    userId?: string;
    contentEntitiesById: Record<string, ContentEntity>;
    referencesByContentEntityId?: Record<
      string,
      MemexResultCardReferences | undefined
    >;
  },
): string {
  const referenceId = pickAnnotationReferenceId(attrs);
  const referenceEntity = referenceId
    ? getContentEntityFromCache({
        contentEntitiesById: context.contentEntitiesById,
        id: referenceId,
      })
    : undefined;
  const resolvedEntity = referenceEntity
    ? (resolveResultCardReferenceRootEntity({
        entity: referenceEntity,
        contentEntitiesById: context.contentEntitiesById,
        referencesByContentEntityId: context.referencesByContentEntityId,
      }) ?? referenceEntity)
    : undefined;
  const fallbackLabel =
    pickNonEmptyString(attrs?.title) ??
    pickNonEmptyString(attrs?.label) ??
    referenceId ??
    "";
  const baseLabel = resolvedEntity
    ? getAnnotationReferenceTitle(resolvedEntity) || fallbackLabel
    : fallbackLabel;
  const timestampLabel = getAnnotationReferenceTimestampLabel(
    referenceEntity,
    attrs,
  );
  const label = timestampLabel ? `${baseLabel} (${timestampLabel})` : baseLabel;
  const url = referenceEntity
    ? (getReferencedContentEntityUrl(referenceEntity, context.runtimeConfig, {
        userId: context.userId,
        getPublicImageUrl,
        getParentEntity: (id) =>
          getContentEntityFromCache({
            contentEntitiesById: context.contentEntitiesById,
            id,
          }),
        getRelatedContentIds: (id) =>
          getContentEntityReferenceIds(
            context.referencesByContentEntityId?.[id]?.contentEntityIds,
          ),
      }) ?? pickNonEmptyString(attrs?.url))
    : pickNonEmptyString(attrs?.url);

  const videoTimestampRange =
    referenceEntity?.type === "selector" && url
      ? renderVideoTimestampRange(referenceEntity, url)
      : null;
  if (videoTimestampRange) {
    return videoTimestampRange;
  }

  if (!url) {
    return label;
  }

  const escapedLabel = label
    .replace(/\\/g, "\\\\")
    .replace(/\[/g, "\\[")
    .replace(/]/g, "\\]");
  const escapedUrl = url.replace(/\)/g, "\\)");
  return `[${escapedLabel}](${escapedUrl})`;
}

function getAnnotationReferenceTimestampLabel(
  entity: ContentEntity | undefined,
  attrs: Record<string, unknown> | undefined,
): string | null {
  const startTime =
    entity?.type === "selector" &&
    "start_time" in entity &&
    typeof entity.start_time === "number"
      ? entity.start_time
      : typeof attrs?.startTime === "number"
        ? attrs.startTime
        : null;
  const endTime =
    entity?.type === "selector" &&
    "end_time" in entity &&
    typeof entity.end_time === "number"
      ? entity.end_time
      : typeof attrs?.endTime === "number"
        ? attrs.endTime
        : null;

  if (startTime == null) {
    return null;
  }

  const formattedStart = formatSecondsToHHMMSS(startTime);
  return endTime != null && endTime > startTime
    ? `${formattedStart}–${formatSecondsToHHMMSS(endTime)}`
    : formattedStart;
}

function renderVideoTimestampRange(
  selector: SelectorEntity,
  startUrl: string,
): string | null {
  if (
    !("start_time" in selector) ||
    !("end_time" in selector) ||
    typeof selector.start_time !== "number" ||
    !Number.isFinite(selector.start_time) ||
    typeof selector.end_time !== "number" ||
    !Number.isFinite(selector.end_time)
  ) {
    return null;
  }

  const normalizedStart = Math.max(0, Math.floor(selector.start_time));
  const normalizedEnd = Math.max(
    normalizedStart,
    Math.floor(selector.end_time),
  );
  const timestampedStartUrl = setUrlTimestamp(startUrl, normalizedStart);
  const timestampedEndUrl = setUrlTimestamp(startUrl, normalizedEnd);

  return `[${formatSecondsToHHMMSS(normalizedStart)}](${timestampedStartUrl}) - [${formatSecondsToHHMMSS(normalizedEnd)}](${timestampedEndUrl})`;
}

function setUrlTimestamp(url: string, timestamp: number): string {
  try {
    const parsedUrl = new URL(url);
    parsedUrl.searchParams.set("t", String(timestamp));
    return parsedUrl.toString();
  } catch {
    const timestampPattern = /([?&])t=[^&]*/;
    if (timestampPattern.test(url)) {
      return url.replace(timestampPattern, `$1t=${timestamp}`);
    }
    const separator = url.includes("?") ? "&" : "?";
    return `${url}${separator}t=${timestamp}`;
  }
}

function pickAnnotationReferenceId(
  attrs: Record<string, unknown> | undefined,
): string | null {
  return (
    pickNonEmptyString(attrs?.contentId) ??
    pickNonEmptyString(attrs?.content_id) ??
    pickNonEmptyString(attrs?.selectorId) ??
    pickNonEmptyString(attrs?.selector_id) ??
    pickNonEmptyString(attrs?.imageId) ??
    pickNonEmptyString(attrs?.image_id)
  );
}

function pickNonEmptyString(value: unknown): string | null {
  return typeof value === "string" ? trimNonEmptyString(value) : null;
}

function getAnnotationReferenceTitle(entity: ContentEntity): string {
  const candidateValues = [
    "title" in entity ? entity.title : undefined,
    "source_title" in entity ? entity.source_title : undefined,
    "author_name" in entity ? entity.author_name : undefined,
    "text" in entity ? entity.text : undefined,
    "description" in entity ? entity.description : undefined,
  ];

  for (const value of candidateValues) {
    const title = trimNonEmptyString(
      typeof value === "string" ? value.replace(/\s+/g, " ") : null,
    );
    if (title) {
      return title;
    }
  }

  return entity.id;
}
