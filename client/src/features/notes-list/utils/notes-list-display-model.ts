import type { AnnotationRelatedAnnotationsFilter } from "../types";
import {
  AnnotationEntity,
  ContentEntity,
  ContentEntityReference,
} from "@app/common/features/page-interactions/types";
import { filterContentEntityReferences } from "@app/common/features/page-interactions/types";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import type { SharedNoteSourceListItem } from "@app/common/features/sharing/types";
import { resolveContentEntityByAnyId } from "@/features/core/utils/content-entity-cache";

export function isAnnotationOwnedByCurrentUser(
  note: AnnotationEntity,
  currentUserId?: string,
): boolean {
  return currentUserId != null && note.user_id === currentUserId;
}

export function getDisplayedNoteReferences(params: {
  references?: ContentEntityReference[];
  isAnnotationRepliesMode: boolean;
  annotationRelatedAnnotationsFilter: AnnotationRelatedAnnotationsFilter;
}): ContentEntityReference[] {
  const references = params.references ?? [];
  return filterContentEntityReferences(references, (reference) =>
    params.isAnnotationRepliesMode
      ? reference.type ===
        (params.annotationRelatedAnnotationsFilter === "replies"
          ? "reply"
          : "quote")
      : reference.type !== "reply",
  );
}

export function getNotesSourceCountsFromReferences(params: {
  references: ContentEntityReference[];
  sharedSources: SharedNoteSourceListItem[];
  contentEntities: Record<string, ContentEntity>;
  currentUserId?: string;
}): {
  myNotesCount: number;
  sharedNotesCountByResourceId: Record<string, number>;
} {
  const sharedNotesCountByResourceId = Object.fromEntries(
    params.sharedSources.map((source) => [source.sharedResourceId, 0]),
  ) as Record<string, number>;
  let myNotesCount = 0;

  for (const reference of params.references) {
    const contentEntity = resolveContentEntityByAnyId(
      { contentEntities: params.contentEntities },
      reference.id,
    );
    const entityType = reference.entityType ?? contentEntity?.type;

    if (entityType !== "annotation") {
      continue;
    }

    let sharedResourceIds = reference.sharedResourceIds ?? [];
    if (
      sharedResourceIds.length === 0 &&
      reference.entityType === "annotation" &&
      params.currentUserId == null
    ) {
      myNotesCount += 1;
    }

    if (
      sharedResourceIds.length === 0 &&
      contentEntity?.type === "annotation"
    ) {
      const inferredSharedResourceIds = params.sharedSources
        .filter(
          (source) =>
            source.ownerUserId === contentEntity.user_id ||
            source.participants.some(
              (participant) =>
                participant.userId === contentEntity.user_id &&
                (participant.role === "owner" || participant.role === "writer"),
            ),
        )
        .map((source) => source.sharedResourceId);

      sharedResourceIds = inferredSharedResourceIds;
    }

    if (
      contentEntity?.type === "annotation" &&
      isAnnotationOwnedByCurrentUser(contentEntity, params.currentUserId)
    ) {
      myNotesCount += 1;
    }

    for (const sharedResourceId of sharedResourceIds) {
      if (sharedResourceId in sharedNotesCountByResourceId) {
        sharedNotesCountByResourceId[sharedResourceId] += 1;
      }
    }
  }

  return {
    myNotesCount,
    sharedNotesCountByResourceId,
  };
}

export function getSharedSourceParticipantName(params: {
  source: SharedNoteSourceListItem;
  userId: string;
  publicUserProfilesById: Record<string, PublicUserProfile>;
}): string {
  const participant = params.source.participants.find(
    (sourceParticipant) => sourceParticipant.userId === params.userId,
  );
  const cachedProfile =
    params.publicUserProfilesById[params.userId] ?? participant?.profile;

  return (
    cachedProfile?.name?.trim() || participant?.name?.trim() || "Shared user"
  );
}

export function getLoadedVisibleNoteCount(notes: AnnotationEntity[]): number {
  return notes.filter((note) => {
    const localNote = note as AnnotationEntity & {
      unsaved?: boolean;
      localSaveFailed?: boolean;
    };

    return localNote.unsaved !== true || localNote.localSaveFailed === true;
  }).length;
}

export function isXUrl(url: string | undefined): boolean {
  if (!url) {
    return false;
  }
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return (
      hostname === "x.com" ||
      hostname.endsWith(".x.com") ||
      hostname === "twitter.com" ||
      hostname.endsWith(".twitter.com")
    );
  } catch {
    return false;
  }
}
