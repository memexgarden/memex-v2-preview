import type { SharedNoteSourceListItem } from "@app/common/features/sharing/types";
import type {
  NotesListProps,
  NotesListState,
  NotesAccess,
} from "./logic-types";
import {
  getSourceSelectionFromContext,
  hasSourceContextChanged,
} from "./source-selection";
import type { NotesListSourceContext, NotesSourceSelection } from "../types";

export function notesAccess({
  contentEntityId,
  currentUserId,
  hasAuthSession,
  cachedPublicToken,
  sourceContext,
}: NotesAccess): NotesAccess {
  return {
    contentEntityId,
    currentUserId,
    hasAuthSession,
    cachedPublicToken,
    sourceContext,
  };
}

export function hasNotesAccessChanged(
  previous: NotesAccess,
  current: NotesAccess,
) {
  return (
    previous.currentUserId !== current.currentUserId ||
    previous.hasAuthSession !== current.hasAuthSession ||
    previous.cachedPublicToken !== current.cachedPublicToken ||
    previous.sourceContext?.publicToken !==
      current.sourceContext?.publicToken ||
    previous.sourceContext?.publicNoteId !== current.sourceContext?.publicNoteId
  );
}

/** The state of a notes list before its first load. */
export function getInitialNotesListState(
  props: NotesListProps,
): NotesListState {
  return {
    loadedAccess: null,
    lastFocusedId: null,
    shouldResetNewNoteEditor: false,
    editModes: {},
    isSearchOpen: {},
    isTagPickerOpen: {},
    editingEnabled: {},
    isSourceDropdownOpen: false,
    isExportDropdownOpen: false,
    isExportCopied: false,
    selectedSource: getSourceSelectionFromContext(props.sourceContext),
    annotationRelatedAnnotationsFilter: "replies",
    sharedNoteSources: [],
    sharedNoteSourcesByContentEntityId: {},
    sharedNoteSourcesContentEntityId: null,
    sharedNoteSourcesLoadState: "pristine",
    sharedNoteSourcesLoadError: null,
    selectedSharedSourceNotesLoadState: "pristine",
    selectedSharedSourceNotesLoadError: null,
    unsavedNotesRetryState: "pristine",
    unsavedNotesRetryError: null,
    notesLoadState: "pristine",
    notesLoadError: null,
    restoreUnsavedNotesState: "pristine",
    restoreUnsavedNotesError: null,
    exportNotesState: "pristine",
    exportNotesError: null,
    succeededUnsavedNoteRetryIds: {},
  };
}

/**
 * Tells if new inputs need a notes reload: a new content, a new forced load
 * or a changed source context. Dropping the shared source context keeps
 * the loaded notes.
 */
export function shouldReloadNotesForInputs(
  previous: NotesListProps,
  current: NotesListProps,
): boolean {
  if (hasNotesAccessChanged(previous, current)) return true;
  if (previous.contentEntityId !== current.contentEntityId) {
    return true;
  }

  if (previous.forceLoadRequestKey !== current.forceLoadRequestKey) {
    return true;
  }

  const oldSharedResourceId = previous.sourceContext?.sharedResourceId;
  const newSharedResourceId = current.sourceContext?.sharedResourceId;
  const didDropSharedContext =
    oldSharedResourceId != null &&
    oldSharedResourceId.length > 0 &&
    !newSharedResourceId;

  if (didDropSharedContext) {
    return false;
  }

  return hasSourceContextChanged(previous.sourceContext, current.sourceContext);
}

/**
 * The state of a notes list for its current content: the cached shared
 * sources of the content, closed dropdowns and a new retry state.
 */
export function getContentScopedNotesListState(params: {
  state: NotesListState;
  selectedSource: NotesSourceSelection;
  contentEntityId: string;
  isAnnotationTarget: boolean;
  preserveLoadState: boolean;
}): Partial<NotesListState> {
  const { state, selectedSource, contentEntityId, isAnnotationTarget } = params;
  const cachedSharedNoteSources =
    state.sharedNoteSourcesByContentEntityId[contentEntityId] ?? [];
  const sharedNoteSources = isAnnotationTarget
    ? state.sharedNoteSources
    : cachedSharedNoteSources;
  const sharedNoteSourcesContentEntityId = isAnnotationTarget
    ? state.sharedNoteSourcesContentEntityId
    : sharedNoteSources.length > 0
      ? contentEntityId
      : null;
  return {
    isSourceDropdownOpen: false,
    isExportDropdownOpen: false,
    isExportCopied: false,
    selectedSource,
    sharedNoteSources,
    sharedNoteSourcesContentEntityId,
    sharedNoteSourcesLoadState:
      params.preserveLoadState && sharedNoteSources.length > 0
        ? "success"
        : "pristine",
    selectedSharedSourceNotesLoadState:
      params.preserveLoadState && selectedSource.type === "sharedResource"
        ? "success"
        : "pristine",
    unsavedNotesRetryState: "pristine",
    unsavedNotesRetryError: null,
    sharedNoteSourcesLoadError: null,
    selectedSharedSourceNotesLoadError: null,
    succeededUnsavedNoteRetryIds: {},
  };
}

/** The shared sources with a new title of one source in every cache. */
export function getSharedNoteSourcesWithTitle(params: {
  state: NotesListState;
  sharedResourceId: string;
  title?: string | null;
}): Pick<
  NotesListState,
  "sharedNoteSources" | "sharedNoteSourcesByContentEntityId"
> {
  const nextTitle = params.title?.trim() || null;
  const updateSources = (sources: SharedNoteSourceListItem[]) =>
    sources.map((source) =>
      source.sharedResourceId === params.sharedResourceId
        ? { ...source, title: nextTitle }
        : source,
    );

  return {
    sharedNoteSources: updateSources(params.state.sharedNoteSources),
    sharedNoteSourcesByContentEntityId: Object.fromEntries(
      Object.entries(params.state.sharedNoteSourcesByContentEntityId).map(
        ([contentEntityId, sources]) => [
          contentEntityId,
          updateSources(sources),
        ],
      ),
    ),
  };
}

/**
 * The source context of a shared source: its owner and writers are the
 * authors. An unknown source gives only its id.
 */
export function getSharedNoteSourceContextOf(
  sources: SharedNoteSourceListItem[],
  sharedResourceId: string,
): NotesListSourceContext {
  const selectedSharedSource = sources.find(
    (source) => source.sharedResourceId === sharedResourceId,
  );

  if (selectedSharedSource == null) {
    return { sharedResourceId };
  }

  return {
    sharedResourceId: selectedSharedSource.sharedResourceId,
    authorUserIds: [
      ...new Set([
        selectedSharedSource.ownerUserId,
        ...selectedSharedSource.participants
          .filter((participant) => participant.role !== "viewer")
          .map((participant) => participant.userId),
      ]),
    ],
  };
}
