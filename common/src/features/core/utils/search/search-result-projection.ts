import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";

export type SearchResultProjection = {
  includeFields?: string[];
  excludeFields?: string[];
};

const SEARCH_RESULT_REQUIRED_FIELDS = new Set(["id", "type"]);

type ContentEntityRecord = Record<string, unknown>;

const normalizeProjectionFieldList = (
  values?: string[],
): string[] | undefined => {
  if (!values || values.length === 0) {
    return undefined;
  }

  const normalized = values
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .filter((value) => value.length > 0);

  return normalized.length > 0 ? [...new Set(normalized)] : undefined;
};

const buildSearchResultProjection = (projection?: SearchResultProjection) => {
  const includeFields = normalizeProjectionFieldList(projection?.includeFields);
  const excludeFields = new Set(
    normalizeProjectionFieldList(projection?.excludeFields) ?? [],
  );

  const includeSet = includeFields ? new Set(includeFields) : undefined;
  if (includeSet) {
    for (const field of SEARCH_RESULT_REQUIRED_FIELDS) {
      includeSet.add(field);
    }
  }

  return {
    includeSet,
    excludeSet: excludeFields.size > 0 ? excludeFields : undefined,
  };
};

export const getRequiredSearchResultContentId = (
  entity: ContentEntity,
): string => {
  if (typeof entity.id === "string" && isUuidString(entity.id)) {
    return entity.id;
  }

  throw new Error(
    `Search result "${entity.id}" is missing required content entity id`,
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

export const projectContentEntity = (
  entity: ContentEntity,
  projection?: SearchResultProjection,
): ContentEntity => {
  if (!projection) {
    return entity;
  }

  const { includeSet, excludeSet } = buildSearchResultProjection(projection);
  const hasIncludes = includeSet != null;
  const hasExcludes = excludeSet != null && excludeSet.size > 0;

  if (!hasIncludes && !hasExcludes) {
    return entity;
  }

  const sourceKeys = Object.keys(entity);
  const output: Partial<ContentEntity> = {};

  const keysToCopy = hasIncludes ? [...includeSet] : sourceKeys;
  for (const key of keysToCopy) {
    if (hasExcludes && excludeSet && excludeSet.has(key)) {
      continue;
    }
    if (key in entity) {
      setProjectedContentEntityValue(
        output,
        key,
        getContentEntityValue(entity, key),
      );
    }
  }

  for (const requiredField of SEARCH_RESULT_REQUIRED_FIELDS) {
    const sourceValue = getContentEntityValue(entity, requiredField);
    if (sourceValue !== undefined) {
      setProjectedContentEntityValue(output, requiredField, sourceValue);
    }
  }

  return output as ContentEntity;
};
