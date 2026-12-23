import type {
  AnnotationEntity,
  ContentEntity,
  ContentEntityReference,
} from "@app/common/features/page-interactions/types";
import type { SharedNoteSourceListItem } from "@app/common/features/sharing/types";
import { resolveContentEntityByAnyId } from "@/features/core/utils/content-entity-cache";
import type { NotesListSourceContext, NotesSourceSelection } from "../types";

export function getReferencesForSelectedNotesSource(params: {
  rootReferences?: ContentEntityReference[];
  selectedSharedResourceId?: string;
  selectedSharedSource?: SharedNoteSourceListItem;
  isAnnotationRepliesMode: boolean;
  contentEntities: Record<string, ContentEntity>;
}): ContentEntityReference[] {
  const rootReferences = params.rootReferences ?? [];

  if (params.isAnnotationRepliesMode) {
    return rootReferences;
  }

  if (!params.selectedSharedResourceId) {
    return rootReferences;
  }

  const sharedSourceAuthorUserIds = params.selectedSharedSource
    ? getSharedSourceAuthorUserIds(params.selectedSharedSource)
    : null;

  const selectedSharedResourceId = params.selectedSharedResourceId;
  return rootReferences.filter(
    (reference) =>
      reference.sharedResourceIds?.includes(selectedSharedResourceId) ||
      isReferenceAuthoredBySharedSourceWriter({
        reference,
        contentEntities: params.contentEntities,
        sharedSourceAuthorUserIds,
      }),
  );
}

function isReferenceAuthoredBySharedSourceWriter(params: {
  reference: ContentEntityReference;
  contentEntities: Record<string, ContentEntity>;
  sharedSourceAuthorUserIds: Set<string> | null;
}): boolean {
  if (params.sharedSourceAuthorUserIds == null) {
    return false;
  }

  const contentEntity = resolveContentEntityByAnyId(
    { contentEntities: params.contentEntities },
    params.reference.id,
  );

  return (
    contentEntity?.type === "annotation" &&
    contentEntity.user_id != null &&
    params.sharedSourceAuthorUserIds.has(contentEntity.user_id)
  );
}

function getSharedSourceAuthorUserIds(
  source: SharedNoteSourceListItem,
): Set<string> {
  return new Set([
    source.ownerUserId,
    ...source.participants
      .filter((participant) => participant.role !== "viewer")
      .map((participant) => participant.userId),
  ]);
}

export function getSelectedSourceAuthorUserIds(params: {
  selectedSource: NotesSourceSelection;
  selectedSharedSource?: SharedNoteSourceListItem;
  sourceContext?: NotesListSourceContext;
  currentUserId?: string;
}): Set<string> | undefined {
  if (params.selectedSource.type === "my") {
    if (params.sourceContext?.publicNoteId?.trim()) {
      return undefined;
    }

    return params.currentUserId ? new Set([params.currentUserId]) : undefined;
  }

  if (params.selectedSharedSource) {
    return getSharedSourceAuthorUserIds(params.selectedSharedSource);
  }

  if (
    params.sourceContext?.sharedResourceId ===
      params.selectedSource.sharedResourceId &&
    params.sourceContext.authorUserIds != null
  ) {
    return new Set(params.sourceContext.authorUserIds);
  }

  return new Set();
}

export function filterNotesByAuthor(params: {
  notes: AnnotationEntity[];
  authorUserIds?: Set<string>;
}): AnnotationEntity[] {
  if (params.authorUserIds == null) {
    return params.notes;
  }

  if (params.authorUserIds.size === 0) {
    return [];
  }

  return params.notes.filter(
    (note) => note.user_id != null && params.authorUserIds?.has(note.user_id),
  );
}

export function filterNotesBySelectedSourceVisibility(params: {
  notes: AnnotationEntity[];
  selectedSource: NotesSourceSelection;
  publicNoteId?: string;
}): AnnotationEntity[] {
  const publicNoteId = params.publicNoteId?.trim();
  if (publicNoteId) {
    return params.notes.filter(
      (note) => note.id === publicNoteId && note.private !== true,
    );
  }

  if (params.selectedSource.type === "my") {
    return params.notes;
  }

  return params.notes.filter((note) => note.private !== true);
}
