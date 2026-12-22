import {
  getAutoTagPromptUsageMicros,
  USAGE_LIST_PRICE_MICROS,
} from "@app/common/features/entitlements/constants";
import type { AutoTaggingAiPromptApplyTo } from "@app/common/features/auto-tagging/types";
import type { AutoTagContentContext } from "../storage/auto-tagging-storage";
import { pickMetadataText } from "./content-context";
import type { AiPromptTask } from "./rule-conditions";

const AUTO_TAG_FULL_CONTENT_MAX_CHARS = 50_000;
const AUTO_TAG_FULL_CONTENT_OUTPUT_TOKEN_BUFFER = 256;

function appendTextWithinLimit(params: {
  currentText: string;
  nextPart: string;
  maxChars: number;
}): string {
  const part = params.nextPart.trim();
  if (!part) {
    return params.currentText;
  }
  const nextText =
    params.currentText.length > 0 ? `${params.currentText}\n\n${part}` : part;
  if (nextText.length <= params.maxChars) {
    return nextText;
  }

  const remaining =
    params.maxChars -
    params.currentText.length -
    (params.currentText.length > 0 ? 2 : 0);
  if (remaining <= 0) {
    return params.currentText;
  }
  return `${params.currentText}${params.currentText.length > 0 ? "\n\n" : ""}${part.slice(
    0,
    remaining,
  )}`;
}

export function buildAiContext(params: {
  context: AutoTagContentContext;
  /** Accepted for persisted legacy rules; classification always uses source content. */
  applyTo?: AutoTaggingAiPromptApplyTo;
}): string {
  const titleParts = pickMetadataText(params.context.metadata, ["title"]);
  const descriptionParts =
    params.context.contentType === "web"
      ? pickMetadataText(params.context.metadata, ["description"])
      : [];

  const allParts = [
    ...titleParts,
    ...descriptionParts,
    ...params.context.chunkTexts,
  ];
  const dedupedParts = [...new Set(allParts)];
  let text = "";

  for (const part of dedupedParts) {
    const nextText = appendTextWithinLimit({
      currentText: text,
      nextPart: part,
      maxChars: AUTO_TAG_FULL_CONTENT_MAX_CHARS,
    });
    text = nextText;
    if (text.length >= AUTO_TAG_FULL_CONTENT_MAX_CHARS) {
      break;
    }
  }

  return text;
}

export function getPromptUsageMicrosForTasks(tasks: AiPromptTask[]): number {
  const totalPromptChars = tasks.reduce(
    (total, task) => total + task.prompt.length,
    0,
  );
  if (totalPromptChars === 0) {
    return 0;
  }

  return getAutoTagPromptUsageMicros(totalPromptChars);
}

function estimateTokenCount(text: string): number {
  return Math.ceil(text.length / 3) + AUTO_TAG_FULL_CONTENT_OUTPUT_TOKEN_BUFFER;
}

export function estimateFullContentUsageMicros(
  tasks: Array<AiPromptTask & { context: string }>,
): number {
  const estimatedTokens = tasks.reduce(
    (total, task) =>
      total + estimateTokenCount(`${task.prompt}\n\n${task.context}`),
    0,
  );
  return Math.ceil(
    (estimatedTokens / 1000) * USAGE_LIST_PRICE_MICROS.AI_USAGE_PER_1000_TOKENS,
  );
}
