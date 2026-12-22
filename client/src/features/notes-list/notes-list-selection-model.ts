import {
  filterNotesByAuthor,
  filterNotesBySelectedSourceVisibility,
  getReferencesForSelectedNotesSource,
  getSelectedSourceAuthorUserIds,
} from "./notes-source-filtering";
import {
  getContentEntityDisplayTitle,
  getEquivalentContentEntityIds,
  getReferencesForCachedContentEntity,
} from "./notes-content-cache";
import { AnnotationEntity } from "@app/common/features/page-interactions/types";
import { getContentEntityReferenceIds } from "@app/common/features/page-interactions/types";
import { isPersistedContentEntityType } from "@app/common/features/page-interactions/content-entity-types";
import { buildSharedNotesReferenceKey } from "@/features/sharing/shared-notes";
import {
  getCanonicalContentEntityId,
  resolveContentEntityByAnyId,
} from "@/ui-scripts/content-entity-cache";
import type { Props } from "./ui/notes-list-props";
import type { useNotesListLogics } from "./ui/use-notes-list-logics";
import type { NotesListState } from "./logic-types";
import type { NotesListViewLogicState } from "./utils/notes-list-view-state";
import {
  getDisplayedNoteReferences,
  getLoadedVisibleNoteCount,
  getNotesSourceCountsFromReferences,
} from "./notes-list-display-model";

type NotesListLogicsResult = ReturnType<typeof useNotesListLogics>;

type NotesListSelectionModel = ReturnType<typeof getNotesListSelectionModel>;

export function getNotesListSelectionModel(params: {
  props: Pick<Props, "sourceContext" | "forceLoadRequestKey">;
  state: NotesListState;
  notesRenderModelReadyKey: NotesListViewLogicState["notesRenderModelReadyKey"];
  contentEntities: NotesListLogicsResult["contentEntities"];
  referencesByContentEntityId: NotesListLogicsResult["referencesByContentEntityId"];
  notesLoadStateByContentEntityId: NotesListLogicsResult["notesLoadStateByContentEntityId"];
  resolvedContentEntity: NotesListLogicsResult["resolvedContentEntity"];
  resolvedContentEntityId: string;
  currentUserId: string | undefined;
}) {
  const {
    props,
    state,
    notesRenderModelReadyKey,
    contentEntities,
    referencesByContentEntityId,
    notesLoadStateByContentEntityId,
    resolvedContentEntity,
    resolvedContentEntityId,
    currentUserId,
  } = params;
  const isAnnotationRepliesMode = resolvedContentEntity?.type === "annotation";
  const isPublicTokenSharedReader = !!props.sourceContext?.publicToken?.trim();
  const isPublicNoteReader = !!props.sourceContext?.publicNoteId?.trim();
  const selectedSource = state.selectedSource;
  const annotationRelatedAnnotationsFilter =
    state.annotationRelatedAnnotationsFilter;
  const selectedSharedResourceId =
    selectedSource.type === "sharedResource"
      ? selectedSource.sharedResourceId
      : undefined;
  const selectedSharedSource = selectedSharedResourceId
    ? state.sharedNoteSources.find(
        (source) => source.sharedResourceId === selectedSharedResourceId,
      )
    : undefined;
  const selectedNotesSourceKey =
    selectedSource.type === "sharedResource"
      ? `shared-source:${selectedSource.sharedResourceId}`
      : "my";
  const selectedNotesRenderKey = isAnnotationRepliesMode
    ? resolvedContentEntityId
    : `${resolvedContentEntityId}:${selectedNotesSourceKey}`;
  const selectedNotesLoadStateKey =
    selectedSharedResourceId != null && !isAnnotationRepliesMode
      ? buildSharedNotesReferenceKey({
          sharedResourceId: selectedSharedResourceId,
          contentId: resolvedContentEntityId,
        })
      : resolvedContentEntityId;
  const selectedContentReferences = getReferencesForCachedContentEntity({
    id: resolvedContentEntityId,
    contentEntities,
    referencesByContentEntityId,
  });
  const selectedSourceReferences = getReferencesForSelectedNotesSource({
    rootReferences: selectedContentReferences?.contentEntityIds,
    selectedSharedResourceId: isAnnotationRepliesMode
      ? undefined
      : selectedSharedResourceId,
    selectedSharedSource,
    isAnnotationRepliesMode,
    contentEntities,
  });
  const hasSelectedNotesReferenceCache =
    (referencesByContentEntityId[selectedNotesLoadStateKey]?.contentEntityIds
      .length ?? 0) > 0;
  const pageNotesLoadState =
    notesLoadStateByContentEntityId[resolvedContentEntityId];
  const hasPageNotesReferenceCache =
    selectedContentReferences != null &&
    selectedContentReferences.contentEntityIds.length > 0;
  const displayedNoteReferences = getDisplayedNoteReferences({
    references: selectedContentReferences?.contentEntityIds,
    isAnnotationRepliesMode,
    annotationRelatedAnnotationsFilter,
  });
  const selectedDisplayedNoteReferences = getDisplayedNoteReferences({
    references: selectedSourceReferences,
    isAnnotationRepliesMode,
    annotationRelatedAnnotationsFilter,
  });
  const sourceCounts = getNotesSourceCountsFromReferences({
    references: displayedNoteReferences,
    sharedSources: state.sharedNoteSources,
    contentEntities,
    currentUserId,
  });
  const notesLoadState =
    notesLoadStateByContentEntityId[selectedNotesLoadStateKey] ||
    (hasSelectedNotesReferenceCache ? "success" : undefined) ||
    pageNotesLoadState ||
    (hasPageNotesReferenceCache ? "success" : undefined) ||
    (selectedSharedResourceId != null
      ? state.selectedSharedSourceNotesLoadState
      : "pristine");
  const notesRenderModelKey = `${selectedNotesRenderKey}:${notesLoadState}`;
  const isNotesRenderModelReady =
    notesRenderModelReadyKey === notesRenderModelKey;
  const shouldResolveNoteEntities =
    isNotesRenderModelReady &&
    (notesLoadState === "success" ||
      notesLoadState === "error" ||
      displayedNoteReferences.length > 0);
  const noteReferencesForDisplay =
    notesLoadState === "success" || notesLoadState === "error"
      ? selectedDisplayedNoteReferences
      : displayedNoteReferences;
  const displayedNoteEntities = shouldResolveNoteEntities
    ? (getContentEntityReferenceIds(noteReferencesForDisplay)
        .map((id) => resolveContentEntityByAnyId({ contentEntities }, id))
        .filter(
          (entity): entity is AnnotationEntity => entity?.type === "annotation",
        ) ?? [])
    : [];
  const sourceAuthorUserIds = getSelectedSourceAuthorUserIds({
    selectedSource,
    selectedSharedSource,
    sourceContext: props.sourceContext,
    currentUserId,
  });
  const noteEntities = isAnnotationRepliesMode
    ? displayedNoteEntities
    : filterNotesBySelectedSourceVisibility({
        notes: filterNotesByAuthor({
          notes: displayedNoteEntities,
          authorUserIds: sourceAuthorUserIds,
        }),
        selectedSource,
        publicNoteId: props.sourceContext?.publicNoteId,
      });
  const noteIds = noteEntities.map((note) => note.id);
  const loadedVisibleNoteCount = getLoadedVisibleNoteCount(noteEntities);
  const notesContentEntitySetLoadState: "success" | "running" | "error" =
    noteIds.length > 0
      ? "success"
      : !isNotesRenderModelReady ||
          notesLoadState === "running" ||
          notesLoadState === "pristine"
        ? "running"
        : notesLoadState === "error"
          ? "error"
          : "success";
  const parentAnnotationContentEntitySetLoadState: "success" | "running" =
    resolvedContentEntity?.type === "annotation" ? "success" : "running";
  const notes = noteEntities;
  const selectedNotesSourceLoadIntentKey = `${selectedNotesRenderKey}:${
    props.forceLoadRequestKey ?? "default"
  }`;

  const noteAuthorUserIds = [
    ...new Set(
      notes
        .map((note) => note.user_id)
        .filter((userId): userId is string => {
          return typeof userId === "string" && userId.length > 0;
        }),
    ),
  ];
  const shouldShowNoteAuthors =
    noteAuthorUserIds.length > 1 ||
    (noteAuthorUserIds.length === 1 && noteAuthorUserIds[0] !== currentUserId);
  const noteAuthorHydrationKey = notes
    .map((note) => `${note.id}:${note.user_id ?? ""}`)
    .join("|");
  const shouldShowEmptyNotesPlaceholder =
    notesLoadState === "success" &&
    isNotesRenderModelReady &&
    noteIds.length === 0 &&
    !isAnnotationRepliesMode;
  const shouldRenderNotesSearchList =
    !shouldShowEmptyNotesPlaceholder &&
    (noteIds.length > 0 ||
      notesContentEntitySetLoadState === "running" ||
      notesContentEntitySetLoadState === "error");
  return {
    isAnnotationRepliesMode,
    isPublicTokenSharedReader,
    isPublicNoteReader,
    selectedSharedResourceId,
    selectedSharedSource,
    selectedNotesRenderKey,
    sourceCounts,
    notesLoadState,
    notesRenderModelKey,
    isNotesRenderModelReady,
    notes,
    noteIds,
    loadedVisibleNoteCount,
    notesContentEntitySetLoadState,
    parentAnnotationContentEntitySetLoadState,
    selectedNotesSourceLoadIntentKey,
    noteAuthorUserIds,
    shouldShowNoteAuthors,
    noteAuthorHydrationKey,
    shouldShowEmptyNotesPlaceholder,
    shouldRenderNotesSearchList,
  };
}

export function getNotesListCapabilities(params: {
  props: Pick<Props, "canNavigateBack" | "displayContext">;
  usesSidebarHeader: boolean;
  resolvedContentEntity: NotesListLogicsResult["resolvedContentEntity"];
  canUseNamedEntityIndexing: boolean;
  hasAuthSession: NotesListLogicsResult["hasAuthSession"];
  selectedSidebarSection: NotesListViewLogicState["selectedSidebarSection"];
  currentUserId: string | undefined;
  selectedSharedSource: NotesListSelectionModel["selectedSharedSource"];
  isPublicTokenSharedReader: boolean;
  isPublicNoteReader: boolean;
  isAnnotationRepliesMode: boolean;
  notesLoadState: NotesListSelectionModel["notesLoadState"];
  notes: NotesListSelectionModel["notes"];
}) {
  const {
    props,
    usesSidebarHeader,
    resolvedContentEntity,
    canUseNamedEntityIndexing,
    hasAuthSession,
    selectedSidebarSection,
    currentUserId,
    selectedSharedSource,
    isPublicTokenSharedReader,
    isPublicNoteReader,
    isAnnotationRepliesMode,
    notesLoadState,
    notes,
  } = params;
  const globalContentEntityId = getCanonicalContentEntityId(
    resolvedContentEntity,
  );
  const shareContentType = isPersistedContentEntityType(
    resolvedContentEntity?.type,
  )
    ? resolvedContentEntity.type
    : undefined;
  const shouldShowNamedEntitiesOption =
    canUseNamedEntityIndexing &&
    (!usesSidebarHeader || !props.canNavigateBack) &&
    hasAuthSession === true &&
    !isAnnotationRepliesMode;
  const isNamedEntitiesSection =
    shouldShowNamedEntitiesOption && selectedSidebarSection === "namedEntities";
  const canEditPublicTokenSharedReader =
    !isPublicTokenSharedReader ||
    (currentUserId != null &&
      selectedSharedSource?.currentUserRole === "writer");
  const canEditSelectedSource =
    !isNamedEntitiesSection &&
    !isPublicNoteReader &&
    canEditPublicTokenSharedReader &&
    (selectedSharedSource == null ||
      selectedSharedSource.currentUserRole === "writer");
  const canShareCurrentContentEntity =
    !isNamedEntitiesSection &&
    (!usesSidebarHeader || !props.canNavigateBack) &&
    props.displayContext === "sidebar" &&
    !isAnnotationRepliesMode &&
    hasAuthSession === true &&
    shareContentType != null &&
    globalContentEntityId != null;
  const shouldShowSourceDropdown =
    !isNamedEntitiesSection &&
    (!usesSidebarHeader || !props.canNavigateBack) &&
    hasAuthSession === true &&
    !isAnnotationRepliesMode;
  const canExportNotes =
    !isNamedEntitiesSection && notesLoadState === "success" && notes.length > 0;
  const shouldShowExportButton = !isNamedEntitiesSection && notes.length > 0;
  return {
    globalContentEntityId,
    shareContentType,
    shouldShowNamedEntitiesOption,
    isNamedEntitiesSection,
    canEditSelectedSource,
    canShareCurrentContentEntity,
    shouldShowSourceDropdown,
    canExportNotes,
    shouldShowExportButton,
  };
}

export function getNotesListHeaderModel(params: {
  props: Pick<Props, "title" | "displayContext">;
  usesSidebarHeader: boolean;
  isAnnotationRepliesMode: boolean;
  annotationSourceEntity: NotesListLogicsResult["notesCacheState"]["annotationSourceEntity"];
  resolvedContentEntity: NotesListLogicsResult["resolvedContentEntity"];
  currentUserName: NotesListLogicsResult["currentUserName"];
  anonymousUserProfile: NotesListLogicsResult["anonymousUserProfile"];
  currentUserPublicProfileLoadState: NotesListLogicsResult["currentUserPublicProfileLoadState"];
  hasAuthSession: NotesListLogicsResult["hasAuthSession"];
  currentUserId: string | undefined;
}) {
  const {
    props,
    usesSidebarHeader,
    isAnnotationRepliesMode,
    annotationSourceEntity,
    resolvedContentEntity,
    currentUserName,
    anonymousUserProfile,
    currentUserPublicProfileLoadState,
    hasAuthSession,
    currentUserId,
  } = params;
  const currentUserDisplayName =
    currentUserName?.trim() || anonymousUserProfile?.name?.trim();
  const hasResolvedCurrentUserDisplayNameState =
    currentUserPublicProfileLoadState === "success";
  const shouldShowAnonymousUserHeader =
    usesSidebarHeader &&
    props.displayContext === "sidebar" &&
    hasAuthSession === true &&
    currentUserId != null &&
    hasResolvedCurrentUserDisplayNameState &&
    !currentUserDisplayName;
  const displayTitle = isAnnotationRepliesMode
    ? (getContentEntityDisplayTitle(annotationSourceEntity ?? undefined, {
        allowIdFallback: false,
      }) ?? props.title)
    : props.title;
  const sidebarHeaderTitle =
    displayTitle ??
    getContentEntityDisplayTitle(resolvedContentEntity) ??
    "Notes";
  const annotationReferenceSuppressionEntities = isAnnotationRepliesMode
    ? [resolvedContentEntity, annotationSourceEntity]
    : [resolvedContentEntity];
  const annotationReferenceSuppressionEntityIds =
    annotationReferenceSuppressionEntities.flatMap((entity) =>
      getEquivalentContentEntityIds(entity),
    );
  const annotationReferenceSuppressionContentEntityId =
    annotationReferenceSuppressionEntityIds[0];
  const suppressedAnnotationReferenceEntityIds =
    annotationReferenceSuppressionEntityIds.filter(
      (id, index, ids): id is string =>
        typeof id === "string" &&
        id.trim().length > 0 &&
        ids.indexOf(id) === index,
    );
  return {
    shouldShowAnonymousUserHeader,
    displayTitle,
    sidebarHeaderTitle,
    annotationReferenceSuppressionContentEntityId,
    suppressedAnnotationReferenceEntityIds,
  };
}
