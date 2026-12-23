import type {
  SearchContentInput,
  SearchContentRawOutput,
  SearchIncludeNotesOption,
} from "@app/common/features/cloud-functions/services/types";
import {
  parsePersistedContentEntityTypes,
  type PersistedContentEntityType,
} from "@app/common/features/page-interactions/types";
import type {
  SharedSearchScopeDefinition,
  SharedSearchScopeRefinement,
} from "@app/common/features/sharing/types";

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

function normalizeStringArray(values?: string[]): string[] | undefined {
  if (!values?.length) {
    return undefined;
  }

  const normalized = values
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));

  return normalized.length ? [...new Set(normalized)] : undefined;
}

function normalizePersistedContentTypeArray(
  values?: readonly unknown[],
): PersistedContentEntityType[] | undefined {
  if (!values?.length) {
    return undefined;
  }

  const normalized = parsePersistedContentEntityTypes({
    values,
    fieldName: "contentTypes",
  });

  return normalized.length ? normalized : undefined;
}

function normalizeLimit(value?: number): number | undefined {
  if (!Number.isFinite(value)) {
    return undefined;
  }

  const normalized = Math.trunc(value!);
  if (normalized <= 0) {
    return undefined;
  }

  return Math.min(normalized, MAX_LIMIT);
}

function normalizeOffset(value?: number): number | undefined {
  if (!Number.isFinite(value)) {
    return undefined;
  }

  const normalized = Math.trunc(value!);
  return normalized >= 0 ? normalized : undefined;
}

function normalizeTimeRange(timeRange?: {
  start?: number;
  end?: number;
}): { start?: number; end?: number } | undefined {
  if (!timeRange) {
    return undefined;
  }

  const start =
    typeof timeRange.start === "number" && Number.isFinite(timeRange.start)
      ? timeRange.start
      : undefined;
  const end =
    typeof timeRange.end === "number" && Number.isFinite(timeRange.end)
      ? timeRange.end
      : undefined;

  if (start == null && end == null) {
    return undefined;
  }

  return { start, end };
}

export function normalizeSharedSearchDefinition(
  definition: SharedSearchScopeDefinition,
): SharedSearchScopeDefinition {
  const query = definition.query?.trim();

  return {
    query: query ? query : undefined,
    tag_ids: normalizeStringArray(definition.tag_ids),
    tagMatchStrategy: definition.tagMatchStrategy,
    contentTypes: normalizePersistedContentTypeArray(definition.contentTypes),
    timeRange: normalizeTimeRange(definition.timeRange),
    sortBy: definition.sortBy,
    limit: normalizeLimit(definition.limit),
    includeNotes: definition.includeNotes,
    includeFields: normalizeStringArray(definition.includeFields),
    excludeFields: normalizeStringArray(definition.excludeFields),
  };
}

function normalizeSharedSearchRefinement(
  refinement?: SharedSearchScopeRefinement,
): SharedSearchScopeRefinement | undefined {
  if (!refinement) {
    return undefined;
  }

  return {
    tag_ids: normalizeStringArray(refinement.tag_ids),
    contentTypes: normalizePersistedContentTypeArray(refinement.contentTypes),
    timeRange: normalizeTimeRange(refinement.timeRange),
    sortBy: refinement.sortBy,
    limit: normalizeLimit(refinement.limit),
    offset: normalizeOffset(refinement.offset),
    includeNotes: refinement.includeNotes,
  };
}

function areAllValuesContained(params: {
  requested?: string[];
  allowed?: string[];
}): boolean {
  const { requested, allowed } = params;
  if (!requested?.length || !allowed?.length) {
    return !requested?.length;
  }

  const allowedSet = new Set(allowed);
  return requested.every((value) => allowedSet.has(value));
}

function resolveTimeRange(params: {
  base?: SharedSearchScopeDefinition["timeRange"];
  refinement?: SharedSearchScopeRefinement["timeRange"];
}): SharedSearchScopeDefinition["timeRange"] {
  const { base, refinement } = params;
  if (!base) {
    return refinement;
  }
  if (!refinement) {
    return base;
  }

  if (
    (base.start != null &&
      refinement.start != null &&
      refinement.start < base.start) ||
    (base.end != null && refinement.end != null && refinement.end > base.end)
  ) {
    throw new Error("Refinement time range cannot widen the shared scope");
  }

  if (base.start != null && refinement.start == null) {
    throw new Error("Refinement time range cannot remove the shared start");
  }
  if (base.end != null && refinement.end == null) {
    throw new Error("Refinement time range cannot remove the shared end");
  }

  return refinement;
}

function resolveTagFilters(params: {
  base: SharedSearchScopeDefinition;
  refinement?: SharedSearchScopeRefinement;
}): Pick<SearchContentInput, "tag_ids" | "tagMatchStrategy"> {
  const baseTagIds = params.base.tag_ids;
  const refinementTagIds = params.refinement?.tag_ids;

  if (!baseTagIds?.length) {
    return {
      tag_ids: refinementTagIds,
      tagMatchStrategy: refinementTagIds?.length ? "AND" : undefined,
    };
  }

  if (!refinementTagIds?.length) {
    return {
      tag_ids: baseTagIds,
      tagMatchStrategy: params.base.tagMatchStrategy ?? "AND",
    };
  }

  if ((params.base.tagMatchStrategy ?? "AND") === "OR") {
    if (
      !areAllValuesContained({
        requested: refinementTagIds,
        allowed: baseTagIds,
      })
    ) {
      throw new Error(
        "Refinement tags must stay within the shared OR tag scope",
      );
    }

    return {
      tag_ids: refinementTagIds,
      tagMatchStrategy: "OR",
    };
  }

  if (
    !areAllValuesContained({
      requested: baseTagIds,
      allowed: refinementTagIds,
    })
  ) {
    throw new Error("Refinement tags cannot remove shared required tags");
  }

  return {
    tag_ids: [...new Set([...baseTagIds, ...refinementTagIds])],
    tagMatchStrategy: "AND",
  };
}

function resolveContentTypes(params: {
  base?: PersistedContentEntityType[];
  refinement?: PersistedContentEntityType[];
}): PersistedContentEntityType[] | undefined {
  const { base, refinement } = params;

  if (!base?.length) {
    return refinement;
  }

  if (!refinement?.length) {
    return base;
  }

  if (!areAllValuesContained({ requested: refinement, allowed: base })) {
    throw new Error("Refinement content types cannot exceed the shared scope");
  }

  return refinement;
}

function excludePrivateNotes(
  includeNotes: SearchIncludeNotesOption | undefined,
): SearchIncludeNotesOption | undefined {
  if (!includeNotes) {
    return includeNotes;
  }

  return {
    ...(includeNotes === true ? { personal: true } : includeNotes),
    excludePrivate: true,
  };
}

export function buildSharedSearchInput(params: {
  definition: SharedSearchScopeDefinition;
  refinement?: SharedSearchScopeRefinement;
}): SearchContentInput {
  const definition = normalizeSharedSearchDefinition(params.definition);
  const refinement = normalizeSharedSearchRefinement(params.refinement);

  if (definition.includeNotes !== true && refinement?.includeNotes === true) {
    throw new Error("Refinement cannot enable notes for this shared scope");
  }

  const limit =
    definition.limit != null && refinement?.limit != null
      ? Math.min(definition.limit, refinement.limit)
      : (refinement?.limit ?? definition.limit ?? DEFAULT_LIMIT);

  return {
    query: definition.query,
    tag_ids: resolveTagFilters({ base: definition, refinement }).tag_ids,
    tagMatchStrategy: resolveTagFilters({ base: definition, refinement })
      .tagMatchStrategy,
    contentTypes: resolveContentTypes({
      base: definition.contentTypes,
      refinement: refinement?.contentTypes,
    }),
    timeRange: resolveTimeRange({
      base: definition.timeRange,
      refinement: refinement?.timeRange,
    }),
    sortBy: refinement?.sortBy ?? definition.sortBy,
    limit,
    offset: refinement?.offset ?? 0,
    includeNotes: excludePrivateNotes(
      refinement?.includeNotes ?? definition.includeNotes,
    ),
    includeFields: definition.includeFields,
    excludeFields: definition.excludeFields,
  };
}

export function isSearchContentOutput(
  value: unknown,
): value is SearchContentRawOutput {
  if (!value || typeof value !== "object") {
    return false;
  }

  return Array.isArray((value as SearchContentRawOutput).results);
}
