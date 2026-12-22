import {
  getContentEntityReferenceIds,
  type ContentEntity,
} from "@app/common/features/page-interactions/types";
import type { ExtGlobalUIState } from "@/features/global-ui-state/types";
import { buildSharedNotesReferenceKey } from "@/features/sharing/shared-notes";
import { resolveContentEntityByAnyId as resolveCachedContentEntityByAnyId } from "@/ui-scripts/content-entity-cache";
import type { NotesSourceSelection } from "../types";

/** The global caches that the notes list reads. */
export type NotesCacheState = Pick<
  ExtGlobalUIState,
  | "contentEntities"
  | "referencesByContentEntityId"
  | "notesLoadStateByContentEntityId"
>;

/** Finds a cached content entity by any of its ids or by its content id. */
export function resolveNotesContentEntity(
  contentEntities: NotesCacheState["contentEntities"],
  id: string,
): ContentEntity | null {
  return (
    resolveCachedContentEntityByAnyId({ contentEntities }, id) ??
    (Object.values(contentEntities).find((entity) => {
      const contentId = (entity as ContentEntity & { content_id?: unknown })
        .content_id;
      return contentId === id;
    }) as ContentEntity | undefined) ??
    null
  );
}

/** The cache keys under which the references of a content can be. */
export function getContentReferenceCacheKeys(
  contentId: string,
  contentEntity: ContentEntity | null,
): string[] {
  const runtimeContentEntity = contentEntity as
    | (ContentEntity & {
        content_id?: unknown;
        userLibraryId?: unknown;
      })
    | null;

  return [
    contentId,
    contentEntity?.id,
    contentEntity?.external_id,
    runtimeContentEntity?.content_id,
    runtimeContentEntity?.userLibraryId,
  ].filter(
    (id, index, values): id is string =>
      typeof id === "string" &&
      id.trim().length > 0 &&
      values.indexOf(id) === index,
  );
}

/**
 * Tells if the cache has the loaded notes of the selected source, so the
 * notes list can show them without a new load.
 */
export function hasLoadedSourceNotesInCache(params: {
  cache: NotesCacheState;
  contentId: string;
  contentEntity: ContentEntity | null;
  selectedSource: NotesSourceSelection;
}): boolean {
  const { cache, contentId, contentEntity, selectedSource } = params;
  const referenceCacheKey =
    selectedSource.type === "sharedResource" &&
    contentEntity?.type !== "annotation"
      ? buildSharedNotesReferenceKey({
          sharedResourceId: selectedSource.sharedResourceId,
          contentId,
        })
      : contentId;
  const hasPageReferenceCache = getContentReferenceCacheKeys(
    contentId,
    contentEntity,
  ).some(
    (referenceKey) => cache.referencesByContentEntityId[referenceKey] != null,
  );
  const hasSelectedReferenceCache =
    cache.referencesByContentEntityId[referenceCacheKey] != null;
  const hasLoadedSelectedReferenceCache =
    cache.notesLoadStateByContentEntityId[referenceCacheKey] === "success";
  const hasLoadedMyNotes =
    selectedSource.type === "my" &&
    cache.notesLoadStateByContentEntityId[contentId] === "success";

  return (
    (hasPageReferenceCache || hasSelectedReferenceCache) &&
    (hasLoadedSelectedReferenceCache || hasLoadedMyNotes)
  );
}

/**
 * Tells if the cache has notes of the user for a content: its loaded notes,
 * a note of the user in its references, or in a shared source of it.
 */
export function hasCachedUserNotes(params: {
  cache: NotesCacheState;
  contentId: string;
  contentEntity: ContentEntity | null;
  userId: string | undefined;
}): boolean {
  const { cache, contentId, userId } = params;
  if (!userId) {
    return false;
  }

  if (cache.notesLoadStateByContentEntityId[contentId] === "success") {
    return true;
  }

  const hasUserNote = (references: {
    contentEntityIds: Parameters<typeof getContentEntityReferenceIds>[0];
  }) =>
    getContentEntityReferenceIds(references.contentEntityIds).some((noteId) => {
      const note = resolveNotesContentEntity(cache.contentEntities, noteId);
      return note?.type === "annotation" && note.user_id === userId;
    });

  for (const cacheKey of getContentReferenceCacheKeys(
    contentId,
    params.contentEntity,
  )) {
    const cachedReferences = cache.referencesByContentEntityId[cacheKey];
    if (cachedReferences != null && hasUserNote(cachedReferences)) {
      return true;
    }
  }

  const sharedCacheKeySuffix = `:${contentId}`;
  return Object.entries(cache.referencesByContentEntityId).some(
    ([cacheKey, references]) =>
      cacheKey.startsWith("shared:") &&
      cacheKey.endsWith(sharedCacheKeySuffix) &&
      hasUserNote(references),
  );
}

/** Tells if the cache has notes of a shared source for a content. */
export function hasCachedSharedSourceNotes(params: {
  cache: NotesCacheState;
  contentId: string;
  sharedResourceId: string;
}): boolean {
  const referenceCacheKey = buildSharedNotesReferenceKey({
    sharedResourceId: params.sharedResourceId,
    contentId: params.contentId,
  });

  return (
    params.cache.notesLoadStateByContentEntityId[referenceCacheKey] ===
      "success" ||
    params.cache.referencesByContentEntityId[referenceCacheKey]
      ?.contentEntityIds.length > 0
  );
}
