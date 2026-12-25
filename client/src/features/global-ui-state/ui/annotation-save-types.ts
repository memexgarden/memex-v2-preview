import type { JSONContent } from "@tiptap/core";
import type { Deferred, Effect } from "effect";
import type {
  AnnotationEntity,
  ContentEntity,
  SelectorEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { SaveContentUnsavedReference } from "@app/common/features/page-interactions/handlers/types";

export type ReferencedAnnotationSelector = {
  id: string;
  metadata: Record<string, unknown>;
  targetContentId: string;
  unsaved: boolean;
};

export type SelectorWithRuntimeTarget = SelectorEntity & {
  target_entity?: ContentEntity;
  targetEntity?: ContentEntity;
  target_content?: ContentEntity;
  targetContent?: ContentEntity;
};

export type OptimisticAnnotationEntity = AnnotationEntity & {
  unsaved: true;
};

export type UnsavedAnnotationSaveEntry = {
  annotationId: AnnotationEntity["id"];
  targetContentId: ContentEntity["id"];
  referenceCacheKey?: string;
  noteEntity: OptimisticAnnotationEntity & { localSaveFailed?: true };
  relatedContentIds?: ContentEntity["id"][];
  unsavedReferences: SaveContentUnsavedReference[];
  publicToken?: string;
  sharedResourceId?: string;
  tag_ids: TagEntity["id"][];
  isUpdate: boolean;
  savedAt: number;
};

export type SaveNoteToPageOptions = {
  sharedResourceId?: string;
  referenceCacheKey?: string;
  private?: boolean;
  skipAutoSourceReference?: boolean;
  excludedReferenceIds?: ContentEntity["id"][];
};

export type SaveNoteToPageRequest = {
  ownerId: string;
  /** Orders the edits of a note. A later edit has a higher time. */
  submittedAt: number;
  isCurrent: () => boolean;
  note: JSONContent;
  targetContentId: ContentEntity["id"];
  pregeneratedId?: AnnotationEntity["id"];
  isUpdate?: boolean;
  options?: SaveNoteToPageOptions;
  /** The local copy of an edit that waits. It outlives an account change. */
  draft?: UnsavedAnnotationSaveEntry;
  /** A slow save calls this when a local copy of the text is stored. */
  onDraftKept: (noteId: AnnotationEntity["id"]) => Effect.Effect<void>;
};

export type SaveNoteToPageResult = AnnotationEntity["id"] | undefined | void;

export type QueuedAnnotationSave = {
  request: SaveNoteToPageRequest;
  answer: Deferred.Deferred<SaveNoteToPageResult, unknown>;
  releaseTab: () => void;
};

export type UnsavedAnnotationSavesStorage = {
  entries: UnsavedAnnotationSaveEntry[];
};
