import type { WrapperDeps } from "../_shared/wrapper.ts";
import {
  mapContentIdByTypeDeterministic,
  mapContentIdDeterministic,
  mapLibraryIdByTypeDeterministic,
} from "./deterministic-ids.ts";
import { legacyLookupKey } from "./index-helpers";
import { resolveLibraryIdsForLegacyEntries } from "./legacy-library-lookup.ts";
import { IN_QUERY_CHUNK_SIZE } from "./migration-constants.ts";
import type { FirestoreDoc } from "./types.ts";
import { chunkValues } from "./value-normalization.ts";

export function createTargetLibraryIdResolver(
  resolvedLibraryIdsByLegacy: Map<string, string>,
): (legacyId: string) => string | null {
  return (legacyId: string): string | null =>
    resolvedLibraryIdsByLegacy.get(legacyLookupKey({ legacyId })) ?? null;
}

export async function resolveThreadIds(input: {
  deps: WrapperDeps;
  userId: string;
  threadDoc: FirestoreDoc;
}): Promise<{ threadContentId: string; threadLibraryId: string }> {
  const { deps, userId, threadDoc } = input;
  const threadContentId = await mapContentIdByTypeDeterministic(
    userId,
    threadDoc.id,
    "chatThread",
  );
  const fallbackThreadLibraryId = await mapLibraryIdByTypeDeterministic(
    userId,
    threadDoc.id,
    "chatThread",
  );
  const resolvedThreadLibraryIds = await resolveLibraryIdsForLegacyEntries(
    deps,
    userId,
    [
      { legacyId: threadDoc.id, typeHint: "chatThread" },
      { legacyId: threadContentId, typeHint: "chatThread" },
      { legacyId: threadContentId },
    ],
  );
  const threadLibraryId =
    resolvedThreadLibraryIds.get(
      legacyLookupKey({
        legacyId: threadDoc.id,
        typeHint: "chatThread",
      }),
    ) ??
    resolvedThreadLibraryIds.get(
      legacyLookupKey({
        legacyId: threadContentId,
        typeHint: "chatThread",
      }),
    ) ??
    resolvedThreadLibraryIds.get(
      legacyLookupKey({ legacyId: threadContentId }),
    ) ??
    fallbackThreadLibraryId;

  return { threadContentId, threadLibraryId };
}

export async function resolveSelectorLibraryIds(input: {
  userId: string;
  selectorIds: string[];
  resolvedLibraryIdsByLegacy: Map<string, string>;
}): Promise<{
  selectorLibraryIdBySelectorId: Map<string, string>;
  selectorLibraryIdBySelectorContentId: Map<string, string>;
}> {
  const { userId, selectorIds, resolvedLibraryIdsByLegacy } = input;
  const selectorLibraryIdBySelectorId = new Map<string, string>();
  const selectorLibraryIdBySelectorContentId = new Map<string, string>();
  for (const selectorId of selectorIds) {
    const selectorContentEntityId = await mapContentIdDeterministic(
      userId,
      selectorId,
    );
    const existingSelectorLibraryId =
      resolvedLibraryIdsByLegacy.get(
        legacyLookupKey({
          legacyId: selectorId,
          typeHint: "selector",
        }),
      ) ??
      resolvedLibraryIdsByLegacy.get(
        legacyLookupKey({ legacyId: selectorId }),
      ) ??
      resolvedLibraryIdsByLegacy.get(
        legacyLookupKey({
          legacyId: selectorContentEntityId,
          typeHint: "selector",
        }),
      ) ??
      resolvedLibraryIdsByLegacy.get(
        legacyLookupKey({ legacyId: selectorContentEntityId }),
      ) ??
      null;
    const selectorLibraryId =
      existingSelectorLibraryId ??
      (await mapLibraryIdByTypeDeterministic(userId, selectorId, "selector"));
    selectorLibraryIdBySelectorId.set(selectorId, selectorLibraryId);
    selectorLibraryIdBySelectorContentId.set(
      selectorContentEntityId,
      selectorLibraryId,
    );
    resolvedLibraryIdsByLegacy.set(
      legacyLookupKey({ legacyId: selectorId }),
      selectorLibraryId,
    );
    resolvedLibraryIdsByLegacy.set(
      legacyLookupKey({
        legacyId: selectorId,
        typeHint: "selector",
      }),
      selectorLibraryId,
    );
    resolvedLibraryIdsByLegacy.set(
      legacyLookupKey({ legacyId: selectorContentEntityId }),
      selectorLibraryId,
    );
    resolvedLibraryIdsByLegacy.set(
      legacyLookupKey({
        legacyId: selectorContentEntityId,
        typeHint: "selector",
      }),
      selectorLibraryId,
    );
  }
  return {
    selectorLibraryIdBySelectorId,
    selectorLibraryIdBySelectorContentId,
  };
}

export async function resolvePageSegmentExternalIds(input: {
  deps: WrapperDeps;
  userId: string;
  pageSegmentContentIds: string[];
}): Promise<Map<string, string>> {
  const { deps, userId, pageSegmentContentIds } = input;
  const pageSegmentExternalIds = new Map<string, string>();
  if (pageSegmentContentIds.length > 0) {
    const uniqueContentIds = [...new Set(pageSegmentContentIds)];
    const mappedPairs = await Promise.all(
      uniqueContentIds.map(async (cid) => ({
        legacy: cid,
        mapped: await mapContentIdDeterministic(userId, cid),
      })),
    );
    const mappedById = new Map(
      mappedPairs.map((entry) => [entry.mapped, entry.legacy]),
    );
    const mappedIds = mappedPairs.map((m) => m.mapped);
    for (const idsChunk of chunkValues(mappedIds, IN_QUERY_CHUNK_SIZE)) {
      const { data: docs, error } = await deps.db
        .from("content_entities")
        .select("id, external_id")
        .in("id", idsChunk);
      if (error) throw error;
      if (docs) {
        for (const doc of docs) {
          const legacyId = mappedById.get(String(doc.id));
          if (legacyId && doc.external_id) {
            pageSegmentExternalIds.set(legacyId, doc.external_id);
          }
        }
      }
    }
  }
  return pageSegmentExternalIds;
}
