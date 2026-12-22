import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { extractTextFromHtml } from "@app/common/features/core/utils/html-utils";

type SearchResultProjection = {
  includeFields?: string[];
  excludeFields?: string[];
};

type SearchResultProjectionResolved = {
  includeSet?: Set<string>;
  excludeSet: Set<string>;
};

type ContentEntityRecord = Record<string, unknown>;

const SEARCH_RESULT_REQUIRED_FIELDS = ["id", "type"];
const SNIPPET_TEXT_CHAR_LIMIT = 600;

const normalizeProjectionFields = (fields?: string[]): string[] | undefined => {
  if (!fields || fields.length === 0) {
    return undefined;
  }
  const normalized = fields
    .map((field) => (typeof field === "string" ? field.trim() : ""))
    .filter((field) => field.length > 0);

  return normalized.length > 0 ? [...new Set(normalized)] : undefined;
};

const resolveSearchResultProjection = (
  projection?: SearchResultProjection,
): SearchResultProjectionResolved => {
  const includeFields = normalizeProjectionFields(projection?.includeFields);
  const includeSet = includeFields ? new Set(includeFields) : undefined;

  const excludeSet = new Set<string>();
  const excludeFields = normalizeProjectionFields(projection?.excludeFields);
  for (const field of excludeFields ?? []) {
    excludeSet.add(field);
  }
  for (const field of SEARCH_RESULT_REQUIRED_FIELDS) {
    includeSet?.add(field);
    excludeSet.delete(field);
  }

  return { includeSet, excludeSet };
};

export const shouldIncludeHtmlInProjection = (
  projection?: SearchResultProjection,
): boolean => {
  const includeFields = normalizeProjectionFields(projection?.includeFields);
  const excludeFields = normalizeProjectionFields(projection?.excludeFields);

  return (
    includeFields?.includes("html") === true &&
    excludeFields?.includes("html") !== true
  );
};

const getContentEntityValue = (entity: ContentEntity, key: string): unknown =>
  (entity as unknown as ContentEntityRecord)[key];

const setProjectedContentEntityValue = (
  entity: Partial<ContentEntity>,
  key: string,
  value: unknown,
): void => {
  (entity as unknown as ContentEntityRecord)[key] = value;
};

const buildSearchSnippetText = (entity: ContentEntity): string => {
  const candidates: unknown[] = [
    (entity as ContentEntity & { full_text?: unknown }).full_text,
    (entity as ContentEntity & { description?: unknown }).description,
    (entity as ContentEntity & { text?: unknown }).text,
    (entity as ContentEntity & { title?: unknown }).title,
    (entity as ContentEntity & { media?: unknown }).media,
  ];

  let snippetSource = candidates
    .map((candidate) => {
      if (typeof candidate === "string") {
        return candidate;
      }
      if (candidate && typeof candidate === "object") {
        try {
          return JSON.stringify(candidate);
        } catch {
          return "";
        }
      }
      return "";
    })
    .find((candidate) => candidate.trim().length > 0);

  if (
    !snippetSource &&
    typeof (entity as { html?: unknown }).html === "string"
  ) {
    snippetSource = extractTextFromHtml((entity as { html: string }).html);
  }

  return (snippetSource ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, SNIPPET_TEXT_CHAR_LIMIT);
};

export const applySearchResultProjection = (
  entity: ContentEntity,
  projection?: SearchResultProjection,
): ContentEntity => {
  const { includeSet, excludeSet } = resolveSearchResultProjection(projection);
  const projected: Partial<ContentEntity> = {};

  const keysToCopy = includeSet ? [...includeSet] : Object.keys(entity);
  for (const key of keysToCopy) {
    if (excludeSet.has(key)) {
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(entity, key)) {
      setProjectedContentEntityValue(
        projected,
        key,
        getContentEntityValue(entity, key),
      );
    }
  }

  if (!excludeSet.has("snippetText")) {
    const snippetText = buildSearchSnippetText(entity);
    setProjectedContentEntityValue(projected, "snippetText", snippetText);
  }

  return projected as ContentEntity;
};
