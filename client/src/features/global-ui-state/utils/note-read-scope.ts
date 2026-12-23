import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import type { ExtGlobalUIState } from "../types";
import { getReferenceCacheKeysForEntity } from "./content-reference-cache";

export interface NoteReadAccess {
  userId: string | undefined;
  hasAuthSession: ExtGlobalUIState["hasAuthSession"];
  publicToken: string | undefined;
  publicNoteId: string | undefined;
  /** Replies of an annotation share one cache row between resources. */
  annotationResourceId: string | undefined;
}

const differ = (previous?: string, next?: string) =>
  previous !== undefined && next !== undefined && previous !== next;

/**
 * A signed-in reader and a background refresh read one page with and without
 * its public link, so a missing link does not replace a known one.
 */
export function replacesNoteAccess(
  previous: NoteReadAccess,
  next: NoteReadAccess,
): boolean {
  return (
    previous.userId !== next.userId ||
    previous.hasAuthSession !== next.hasAuthSession ||
    previous.annotationResourceId !== next.annotationResourceId ||
    differ(previous.publicNoteId, next.publicNoteId) ||
    (next.userId === undefined
      ? previous.publicToken !== next.publicToken
      : differ(previous.publicToken, next.publicToken))
  );
}

/**
 * The cache without the notes of the previous access. Notes that the same
 * user submitted stay, because no read returns them before their save ends.
 */
export function withoutNotesOfPreviousAccess({
  state,
  contentId,
  submittedIds,
}: {
  state: ExtGlobalUIState;
  contentId: string;
  submittedIds: ReadonlySet<AnnotationEntity["id"]>;
}): Pick<
  ExtGlobalUIState,
  "referencesByContentEntityId" | "notesLoadStateByContentEntityId"
> {
  const aliases = getReferenceCacheKeysForEntity(state, contentId);
  const isKeyOfContent = (key: string) =>
    aliases.includes(key) ||
    (key.startsWith("shared:") &&
      aliases.some((alias) => key.endsWith(":" + alias)));

  const referencesByContentEntityId = { ...state.referencesByContentEntityId };
  for (const [key, row] of Object.entries(referencesByContentEntityId)) {
    if (!isKeyOfContent(key)) continue;
    const contentEntityIds = row.contentEntityIds.filter(({ id }) =>
      submittedIds.has(id),
    );
    if (contentEntityIds.length > 0)
      referencesByContentEntityId[key] = { contentEntityIds, tagIds: [] };
    else delete referencesByContentEntityId[key];
  }
  return {
    referencesByContentEntityId,
    notesLoadStateByContentEntityId: Object.fromEntries(
      Object.entries(state.notesLoadStateByContentEntityId).filter(
        ([key]) => !isKeyOfContent(key),
      ),
    ),
  };
}
