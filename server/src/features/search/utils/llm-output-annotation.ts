import type {
  AnnotationEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import type { ReferencesByResultId } from "@app/common/features/cloud-functions/services/types";
import { decodeHTML } from "@app/common/features/core/utils/html-utils";
import { appendYamlBlock } from "./format-llm-search-output-helpers";
import {
  type MaybeContentEntity,
  toTrimmedString,
  getEntityRecord,
  dedupeStrings,
} from "./llm-output-fields";
import {
  getReplyAnnotations,
  getNonReplyReferenceIds,
} from "./search-result-references";

function formatTimestamp(seconds: number): string {
  const wholeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const remainingSeconds = wholeSeconds % 60;

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, "0")}:${remainingSeconds
      .toString()
      .padStart(2, "0")}`;
  }

  return `${minutes}:${remainingSeconds.toString().padStart(2, "0")}`;
}

function formatTimestampRange(start?: unknown, end?: unknown): string | null {
  const normalizedStart =
    typeof start === "number" && Number.isFinite(start) ? start : null;
  const normalizedEnd =
    typeof end === "number" && Number.isFinite(end) ? end : null;

  if (normalizedStart == null && normalizedEnd == null) {
    return null;
  }
  if (normalizedStart != null && normalizedEnd != null) {
    return `${formatTimestamp(normalizedStart)}-${formatTimestamp(
      normalizedEnd,
    )}`;
  }
  return formatTimestamp(normalizedStart ?? normalizedEnd ?? 0);
}

type AnnotationBlock =
  | { kind: "commentary"; text: string }
  | {
      kind: "reference";
      data: Record<string, string>;
    };

function flushCommentaryBlock(
  buffer: string[],
  blocks: AnnotationBlock[],
): void {
  const text = buffer
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (text.length > 0) {
    blocks.push({ kind: "commentary", text });
  }
  buffer.length = 0;
}

function pickReferenceIds(attrs: Record<string, unknown>): string[] {
  const candidates = [attrs.contentId, attrs.selectorId, attrs.imageId];

  return candidates.flatMap((candidate) => {
    if (typeof candidate !== "string") {
      return [];
    }
    const trimmed = candidate.trim();
    return trimmed.length > 0 ? [trimmed] : [];
  });
}

function buildInlineReferenceData(
  entity: MaybeContentEntity,
  entityById: Map<string, ContentEntity>,
): Record<string, string> {
  const data: Record<string, string> = {
    type: entity.type,
  };

  if (typeof entity.url === "string" && entity.url.trim().length > 0) {
    data.url = entity.url;
  }

  const title = toTrimmedString(getEntityRecord(entity).title);
  const text = toTrimmedString(entity.text);
  const description = toTrimmedString(entity.description);

  if (entity.type === "selector") {
    const selectorType = toTrimmedString(getEntityRecord(entity).selector_type);
    if (selectorType) {
      data.selector_type = selectorType;
    }

    const timestamp = formatTimestampRange(
      getEntityRecord(entity).start_time,
      getEntityRecord(entity).end_time,
    );
    if (timestamp) {
      data.timestamp = timestamp;
    }

    const selectorContent = dedupeStrings([
      toTrimmedString(getEntityRecord(entity).text),
      toTrimmedString(getEntityRecord(entity).quote),
      toTrimmedString(getEntityRecord(entity).description),
    ])[0];
    if (selectorContent) {
      data.content = decodeHTML(selectorContent);
    }

    const targetId = toTrimmedString(getEntityRecord(entity).target_id);
    const target = targetId
      ? (entityById.get(targetId) as MaybeContentEntity | undefined)
      : undefined;

    if (target) {
      const targetTitle = toTrimmedString(getEntityRecord(target).title);
      const targetSummary = dedupeStrings([
        toTrimmedString(target.description),
        toTrimmedString(target.text),
      ])[0];

      if (target.url) {
        data.source_url = target.url;
      }
      if (targetTitle) {
        data.source_title = targetTitle;
      }
      if (targetSummary) {
        data.source_summary = decodeHTML(targetSummary);
      }
    }

    return data;
  }

  if (title) {
    data.title = title;
  }

  if (
    entity.type === "twitter" ||
    entity.type === "reddit" ||
    entity.type === "linkedin" ||
    entity.type === "facebook" ||
    entity.type === "instagram" ||
    entity.type === "instagramProfile" ||
    entity.type === "tiktok"
  ) {
    const content = dedupeStrings([text, description, title])[0];
    if (content) {
      data.content = decodeHTML(content);
    }
    return data;
  }

  const summary = dedupeStrings([description, text])[0];
  if (summary) {
    data.summary = decodeHTML(summary);
  }

  return data;
}

function appendYamlScalar(
  lines: string[],
  indent: number,
  key: string,
  value: string,
): void {
  lines.push(`${"  ".repeat(indent)}${key}: ${JSON.stringify(value)}`);
}

export function buildAnnotationYaml(params: {
  annotation: AnnotationEntity;
  resolvedReferenceIds: string[];
  entityById: Map<string, ContentEntity>;
  referencesByResultId: ReferencesByResultId;
  remainingReplyDepth?: number;
}): string {
  const referenceIdSet = new Set(params.resolvedReferenceIds);
  const blocks: AnnotationBlock[] = [];
  const commentaryBuffer: string[] = [];

  const pushText = (value: string) => {
    if (value.length > 0) {
      commentaryBuffer.push(value);
    }
  };

  const traverse = (node: unknown): void => {
    if (!node) {
      return;
    }

    if (Array.isArray(node)) {
      for (const child of node) {
        traverse(child);
      }
      return;
    }

    if (typeof node !== "object") {
      return;
    }

    const current = node as {
      attrs?: Record<string, unknown>;
      content?: unknown;
      text?: unknown;
      type?: string;
    };

    if (current.type === "text") {
      pushText(typeof current.text === "string" ? current.text : "");
      return;
    }

    if (current.type === "hardBreak") {
      pushText("\n");
      return;
    }

    if (current.type === "paragraph" || current.type === "heading") {
      traverse(current.content);
      pushText("\n\n");
      return;
    }

    if (current.type === "memex-reference") {
      flushCommentaryBlock(commentaryBuffer, blocks);

      const referenceIds = pickReferenceIds(current.attrs ?? {});
      const directReference = referenceIds
        .map((id) => params.entityById.get(id))
        .find((candidate) => candidate != null);
      const entity =
        directReference ??
        (referenceIds.length > 0
          ? Array.from(referenceIdSet)
              .map((id) => params.entityById.get(id))
              .find((candidate) => candidate != null)
          : undefined);

      if (entity) {
        blocks.push({
          kind: "reference",
          data: buildInlineReferenceData(
            entity as MaybeContentEntity,
            params.entityById,
          ),
        });
      }
      return;
    }

    traverse(current.content);
  };

  if (
    params.annotation.content &&
    typeof params.annotation.content === "object"
  ) {
    traverse(params.annotation.content);
  }

  if (
    blocks.length === 0 &&
    typeof params.annotation.text === "string" &&
    params.annotation.text.trim().length > 0
  ) {
    blocks.push({
      kind: "commentary",
      text: params.annotation.text.trim(),
    });
  } else {
    flushCommentaryBlock(commentaryBuffer, blocks);
  }

  const lines = ["annotation:", "  blocks:"];

  for (const block of blocks) {
    lines.push("    - kind: " + block.kind);
    if (block.kind === "commentary") {
      appendYamlBlock(lines, 3, "text", block.text);
      continue;
    }

    for (const [key, value] of Object.entries(block.data)) {
      if (value.includes("\n")) {
        appendYamlBlock(lines, 3, key, value);
      } else {
        appendYamlScalar(lines, 3, key, value);
      }
    }
  }

  if ((params.remainingReplyDepth ?? 1) > 0) {
    const replies = getReplyAnnotations({
      ownerId: params.annotation.id,
      referencesByResultId: params.referencesByResultId,
      entityById: params.entityById,
    });

    if (replies.length > 0) {
      lines.push("  replies:");
      for (const reply of replies) {
        const replyYaml = buildAnnotationYaml({
          annotation: reply,
          resolvedReferenceIds: getNonReplyReferenceIds(
            params.referencesByResultId[reply.id]?.contentEntityIds,
          ),
          entityById: params.entityById,
          referencesByResultId: params.referencesByResultId,
          remainingReplyDepth: 0,
        });

        lines.push("    -");
        for (const line of replyYaml.split("\n")) {
          lines.push(`      ${line}`);
        }
      }
    }
  }

  return lines.join("\n");
}
