import { ConfirmationDialog } from "@/features/core/ui/components/confirmation-dialog";
import { useEffect } from "react";
import { Tabs, TabsList, TabsTab } from "@/features/core/ui/coss/tabs";
import { useLogic } from "@/features/core/logic/use-logic";
import type { NotesSidebarSection } from "../types";
import { NotesShareLogic } from "../notes-share-logic";
import { NotesListSyncLogic } from "../notes-list-sync-logic";
import { hidesNotesTitle } from "../sidebar-header";
import { NotesSidebarHeader } from "./sidebar-header";
import { MemexReferenceEmbedModeContext } from "../../editor/ui/contexts";
import { AnnotationEditorReferenceSearchProvider } from "@/features/annotations/ui/annotation-editor";
import { type SearchResultEntity } from "@/ui-scripts/ui-capabilities";
import { useNotesListLogics } from "./use-notes-list-logics";
import { useNotesListOverlays } from "./use-notes-list-overlays";
import { NotesListExportControl } from "./notes-list-export-control";
import { NotesListComposer } from "./notes-list-composer";
import {
  getNotesListResultCardOverrides,
  isNotesListResultEntityEditable,
} from "./notes-list-result-card-overrides";
import {
  NotesListParentAnnotation,
  NotesListRepliesContent,
} from "./notes-list-search-content";
import { NotesListReferenceSearchDialog } from "./notes-list-reference-search-dialog";
import {
  NotesListAnonymousUserHeader,
  NotesListDisplayNameGates,
} from "./notes-list-display-name-prompts";
import { NotesListSectionTabs } from "./notes-list-section-tabs";
import { NotesListHeaderRow } from "./notes-list-header-row";
import { NotesListSourceDropdown } from "./notes-list-source-dropdown";
import { NotesListShareControl } from "./notes-list-share-control";
import {
  getNotesListCapabilities,
  getNotesListHeaderModel,
  getNotesListSelectionModel,
} from "../notes-list-selection-model";
import type { Props, NotesSidebarSurfaceProps } from "./notes-list-props";
export const NotesSidebarSurface = (props: NotesSidebarSurfaceProps) => (
  <NotesList
    contentEntityId={props.contentEntityId}
    title={props.title}
    headerVariant="sidebar"
    displayContext="sidebar"
    initialEditNoteId={props.initialEditNoteId}
    forceLoadRequestKey={props.forceLoadRequestKey}
    initialEditRequestKey={props.initialEditRequestKey}
    initialNewNoteContent={props.initialNewNoteContent}
    initialNewNoteContentRequestKey={props.initialNewNoteContentRequestKey}
    initialSidebarSection={props.initialSidebarSection}
    sourceContext={props.sourceContext}
    dashboardViewType={props.dashboardViewType}
    canNavigateBack={props.canNavigateBack}
    onNavigateBack={props.onNavigateBack}
    onSourceContextChange={props.onSourceContextChange}
    onOpenNestedNotes={props.onOpenNestedNotes}
    onReferenceSearchStateChange={props.onReferenceSearchStateChange}
  />
);

export const NotesList = (props: Props) => {
  const {
    context,
    canUseNamedEntityIndexing,
    referencesByContentEntityId,
    notesLoadStateByContentEntityId,
    notesCacheState,
    contentEntities,
    currentUserId,
    currentUserName,
    hasAuthSession,
    currentUserPublicProfileLoadState,
    publicUserProfilesById,
    resolvedContentEntityId,
    resolvedContentEntity,
    anonymousUserProfile,
    viewLogic,
    viewState,
    logic,
    state,
  } = useNotesListLogics(props);
  const { SearchComponent, ReferenceSearchOverlaySurface } =
    context.uiCapabilities.search;
  const {
    isShareDropdownOpen,
    isShareDisplayNameGateOpen,
    isAnonymousDisplayNameGateOpen,
    hasNewNoteComposerActivated,
    expandedNewlySavedNoteIds,
    referenceSearchRequest,
    selectedSidebarSection,
    loadedNamedEntityAssociationsByContentId,
    notesRenderModelReadyKey,
    useCompactHeaderActions,
  } = viewState;
  const setIsShareDropdownOpen = viewLogic.setShareDropdownOpen;
  const setIsShareDisplayNameGateOpen = viewLogic.setShareDisplayNameGateOpen;
  const setIsAnonymousDisplayNameGateOpen =
    viewLogic.setAnonymousDisplayNameGateOpen;
  const setHasNewNoteComposerActivated = viewLogic.setNewNoteComposerActivated;
  const setNewNoteEditorInitialDisplayReady =
    viewLogic.setNewNoteEditorInitialDisplayReady;
  const setReferenceSearchRequest = viewLogic.setReferenceSearchRequest;
  const setSelectedSidebarSection = viewLogic.setSelectedSidebarSection;
  const sourceDropdownButtonElement = viewState.sourceDropdownButtonElement;
  const exportButtonElement = viewState.exportButtonElement;
  const shareButtonElement = viewState.shareButtonElement;
  const {
    setSourceDropdownButtonElement,
    setExportButtonElement,
    newNoteEditorRef,
    setHeaderRowRef,
  } = viewLogic;

  const dashboardCardViewType =
    props.displayContext === "dashboard" &&
    props.dashboardViewType != null &&
    props.dashboardViewType !== "desktop"
      ? props.dashboardViewType
      : undefined;
  const usesSidebarHeader = props.headerVariant === "sidebar";
  const isNotesTitleHidden = hidesNotesTitle({
    usesSidebarHeader,
    canNavigateBack: props.canNavigateBack,
    dashboardViewType: props.dashboardViewType,
  });
  const {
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
    shouldShowNoteAuthors,
    noteAuthorHydrationKey,
    shouldShowEmptyNotesPlaceholder,
    shouldRenderNotesSearchList,
  } = getNotesListSelectionModel({
    props,
    state,
    notesRenderModelReadyKey,
    contentEntities,
    referencesByContentEntityId,
    notesLoadStateByContentEntityId,
    resolvedContentEntity,
    resolvedContentEntityId,
    currentUserId,
  });
  const notesContentEntitySetUpdateMode =
    viewLogic.getNotesContentEntitySetUpdateMode({
      noteCount: noteIds.length,
      selectedNotesSourceLoadIntentKey,
      lastRevealedNotesSourceLoadIntentKey:
        viewState.lastRevealedNotesSourceLoadIntentKey,
    });
  const handleOpenNestedNotes = (contentEntityId: string) =>
    logic.openNestedNotes(contentEntityId, props.onOpenNestedNotes);
  const namedEntityAssociations =
    props.namedEntityAssociations ??
    loadedNamedEntityAssociationsByContentId[resolvedContentEntityId] ??
    [];
  const submitNamedEntityFeedback = props.onSubmitNamedEntityFeedback
    ? props.onSubmitNamedEntityFeedback
    : context.bgModules.search.submitNamedEntityFeedback;
  const {
    globalContentEntityId,
    shouldShowNamedEntitiesOption,
    isNamedEntitiesSection,
    canEditSelectedSource,
    canShareCurrentContentEntity,
    shouldShowSourceDropdown,
    canExportNotes,
    shouldShowExportButton,
  } = getNotesListCapabilities({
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
  });
  useLogic({
    LogicClass: NotesListSyncLogic,
    deps: { viewLogic, notesLogic: logic },
    inputs: {
      isAnnotationRepliesMode,
      onSourceContextChange: props.onSourceContextChange,
      selectedSharedResourceId,
      selectedSharedSource,
      notesRenderModelKey,
      notesRenderKey: selectedNotesRenderKey,
      isNotesRenderModelReady,
      notesLoadState,
      selectedNotesSourceLoadIntentKey,
      selectedSidebarSection,
      shouldShowNamedEntitiesOption,
      notes,
      noteAuthorHydrationKey,
    },
  });
  const {
    shouldShowAnonymousUserHeader,
    displayTitle,
    sidebarHeaderTitle,
    annotationReferenceSuppressionContentEntityId,
    suppressedAnnotationReferenceEntityIds,
  } = getNotesListHeaderModel({
    props,
    usesSidebarHeader,
    isAnnotationRepliesMode,
    annotationSourceEntity: isAnnotationRepliesMode
      ? notesCacheState.annotationSourceEntity
      : null,
    resolvedContentEntity,
    currentUserName,
    anonymousUserProfile,
    currentUserPublicProfileLoadState,
    hasAuthSession,
    currentUserId,
  });
  // Effect: focus of the new note editor once per notes source when it can be edited.
  useEffect(() => {
    viewLogic.focusNewNoteEditorIfNeeded(newNoteEditorRef.current, {
      canEditSelectedSource,
      autoFocusKey: selectedNotesRenderKey,
    });
  }, [
    viewLogic,
    newNoteEditorRef,
    canEditSelectedSource,
    selectedNotesRenderKey,
  ]);
  const handleReferenceSearchStateChange =
    viewLogic.handleReferenceSearchStateChange;
  const closeReferenceSearch = () => {
    referenceSearchRequest?.onClose();
    setReferenceSearchRequest(null);
  };
  const { logic: shareLogic } = useLogic({
    LogicClass: NotesShareLogic,
    deps: {
      viewLogic,
      notesLogic: logic,
      globalLogic: context.globalLogic,
      bgModules: context.bgModules,
      services: context.services,
    },
    inputs: {
      canShareCurrentContentEntity,
      globalContentEntityId,
      resolvedContentEntity,
    },
  });

  const requestProfile = context.globalLogic.loadPublicUserProfileById;
  const {
    exportMenuOverlay,
    popoverBinding3,
    popoverBinding4,
    dialogBinding1,
  } = useNotesListOverlays({
    props,
    context,
    state,
    logic,
    shareLogic,
    canExportNotes,
    exportButtonElement,
    sourceDropdownButtonElement,
    shareButtonElement,
    isShareDropdownOpen,
    canShareCurrentContentEntity,
    displayTitle,
    shouldShowSourceDropdown,
    shouldShowExportButton,
    usesSidebarHeader,
    referenceSearchRequest,
    closeReferenceSearch,
  });
  const renderExportControl = (isIconOnly: boolean) => (
    <NotesListExportControl
      isIconOnly={isIconOnly}
      state={state}
      logic={logic}
      notes={notes}
      canExportNotes={canExportNotes}
      exportButtonElement={exportButtonElement}
      setExportButtonElement={setExportButtonElement}
      exportMenuOverlay={exportMenuOverlay}
    />
  );
  const notesComposer = canEditSelectedSource ? (
    <NotesListComposer
      context={context}
      logic={logic}
      viewLogic={viewLogic}
      isAnnotationRepliesMode={isAnnotationRepliesMode}
      annotationRelatedAnnotationsFilter={
        state.annotationRelatedAnnotationsFilter
      }
      initialNewNoteContent={props.initialNewNoteContent}
      initialNewNoteContentRequestKey={props.initialNewNoteContentRequestKey}
      displayContext={props.displayContext}
      resolvedContentEntity={resolvedContentEntity}
      annotationReferenceSuppressionContentEntityId={
        annotationReferenceSuppressionContentEntityId
      }
      hasNewNoteComposerActivated={hasNewNoteComposerActivated}
      canEditSelectedSource={canEditSelectedSource}
      selectedNotesRenderKey={selectedNotesRenderKey}
      isTagPickerOpen={!!state.isTagPickerOpen["new"]}
    />
  ) : null;
  const getResultCardOverrides = (entity: SearchResultEntity) =>
    getNotesListResultCardOverrides({
      entity,
      props,
      state,
      logic,
      canEditSelectedSource,
      currentUserId,
      shouldShowNoteAuthors,
      publicUserProfilesById,
      requestProfile,
    });
  const isResultEntityEditable = (entity: SearchResultEntity): boolean =>
    isNotesListResultEntityEditable({
      entity,
      canEditSelectedSource,
      currentUserId,
    });
  const isSingleNoteCard = props.renderMode === "single-note-card";
  const searchListProps = {
    displayContext: props.displayContext,
    SearchComponent,
    selectedNotesRenderKey,
    dashboardCardViewType,
    annotationReferenceSuppressionContentEntityId,
    suppressedAnnotationReferenceEntityIds,
    handleOpenNestedNotes,
    getResultCardOverrides,
    isResultEntityEditable,
    logic,
    resolvedContentEntityId,
  };
  const parentAnnotationContent =
    (isAnnotationRepliesMode || isSingleNoteCard) && !isNamedEntitiesSection ? (
      <NotesListParentAnnotation
        {...searchListProps}
        parentAnnotationContentEntitySetLoadState={
          parentAnnotationContentEntitySetLoadState
        }
        isSingleNoteCard={isSingleNoteCard}
      />
    ) : null;
  const repliesContent = (
    <NotesListRepliesContent
      {...searchListProps}
      initialEditNoteId={props.initialEditNoteId}
      initialEditRequestKey={props.initialEditRequestKey}
      isNamedEntitiesSection={isNamedEntitiesSection}
      namedEntityAssociations={namedEntityAssociations}
      namedEntityAssociationsLoadState={
        props.namedEntityAssociations != null
          ? "success"
          : viewState.namedEntityAssociationsLoadState
      }
      namedEntityAssociationsLoadError={
        viewState.namedEntityAssociationsLoadError
      }
      submitNamedEntityFeedback={submitNamedEntityFeedback}
      shouldShowEmptyNotesPlaceholder={shouldShowEmptyNotesPlaceholder}
      shouldRenderNotesSearchList={shouldRenderNotesSearchList}
      isAnnotationRepliesMode={isAnnotationRepliesMode}
      noteIds={noteIds}
      notesContentEntitySetUpdateMode={notesContentEntitySetUpdateMode}
      notesContentEntitySetLoadState={notesContentEntitySetLoadState}
      expandedNewlySavedNoteIds={expandedNewlySavedNoteIds}
    />
  );

  const localReferenceSearchOverlay =
    props.onReferenceSearchStateChange == null &&
    referenceSearchRequest != null ? (
      <NotesListReferenceSearchDialog
        dialogBinding={dialogBinding1}
        referenceSearchRequest={referenceSearchRequest}
        ReferenceSearchOverlaySurface={ReferenceSearchOverlaySurface}
        dashboardViewType={props.dashboardViewType}
        onClose={closeReferenceSearch}
      />
    ) : null;

  if (isSingleNoteCard) {
    return (
      <MemexReferenceEmbedModeContext.Provider value="inline-youtube">
        <AnnotationEditorReferenceSearchProvider
          onReferenceSearchStateChange={handleReferenceSearchStateChange}
        >
          <div
            data-feature-part="SingleNoteCardContainer"
            className="flex w-full min-w-0 min-h-screen min-h-dvh"
            data-testid="single-note-card-surface"
          >
            {parentAnnotationContent}
            <ConfirmationDialog logic={logic.plugins.confirmation} />
          </div>
        </AnnotationEditorReferenceSearchProvider>
      </MemexReferenceEmbedModeContext.Provider>
    );
  }

  return (
    <AnnotationEditorReferenceSearchProvider
      onReferenceSearchStateChange={handleReferenceSearchStateChange}
    >
      <div
        data-feature-part="Container"
        role={isNotesTitleHidden ? "region" : undefined}
        aria-label={isNotesTitleHidden ? "Notes" : undefined}
        className="flex flex-col h-full overflow-hidden"
      >
        {localReferenceSearchOverlay}
        <ConfirmationDialog logic={logic.plugins.confirmation} />
        {shouldShowNamedEntitiesOption ? (
          <NotesListSectionTabs
            selectedSidebarSection={selectedSidebarSection}
            setSelectedSidebarSection={setSelectedSidebarSection}
          />
        ) : null}
        <NotesListDisplayNameGates
          context={context}
          shareLogic={shareLogic}
          isShareDisplayNameGateOpen={isShareDisplayNameGateOpen}
          isAnonymousDisplayNameGateOpen={isAnonymousDisplayNameGateOpen}
          setIsShareDisplayNameGateOpen={setIsShareDisplayNameGateOpen}
          setIsShareDropdownOpen={setIsShareDropdownOpen}
          setIsAnonymousDisplayNameGateOpen={setIsAnonymousDisplayNameGateOpen}
        />
        {isNotesTitleHidden ? null : usesSidebarHeader ? (
          <NotesSidebarHeader
            title={sidebarHeaderTitle}
            noteCount={loadedVisibleNoteCount}
            canNavigateBack={props.canNavigateBack}
            onNavigateBack={props.onNavigateBack}
            exportControl={
              shouldShowExportButton
                ? renderExportControl(useCompactHeaderActions)
                : null
            }
            setHeaderRowRef={setHeaderRowRef}
          />
        ) : displayTitle ||
          canShareCurrentContentEntity ||
          props.canNavigateBack ||
          shouldShowSourceDropdown ||
          shouldShowExportButton ? (
          <NotesListHeaderRow
            setHeaderRowRef={setHeaderRowRef}
            canNavigateBack={props.canNavigateBack}
            onNavigateBack={props.onNavigateBack}
            displayTitle={displayTitle}
            sourceDropdown={
              shouldShowSourceDropdown ? (
                <NotesListSourceDropdown
                  state={state}
                  logic={logic}
                  shareLogic={shareLogic}
                  sourceCounts={sourceCounts}
                  canShareCurrentContentEntity={canShareCurrentContentEntity}
                  selectedSidebarSection={selectedSidebarSection}
                  setSelectedSidebarSection={setSelectedSidebarSection}
                  currentUserId={currentUserId}
                  publicUserProfilesById={publicUserProfilesById}
                  requestProfile={requestProfile}
                  selectedSharedSource={selectedSharedSource}
                  selectedSharedResourceId={selectedSharedResourceId}
                  sourceDropdownButtonElement={sourceDropdownButtonElement}
                  setSourceDropdownButtonElement={
                    setSourceDropdownButtonElement
                  }
                  popoverBinding={popoverBinding3}
                />
              ) : null
            }
            exportControl={
              shouldShowExportButton
                ? renderExportControl(useCompactHeaderActions)
                : null
            }
            shareControl={
              canShareCurrentContentEntity ? (
                <NotesListShareControl
                  shareLogic={shareLogic}
                  viewState={viewState}
                  popoverBinding={popoverBinding4}
                  viewLogic={viewLogic}
                  portalContainer={context.shadowRoot ?? undefined}
                />
              ) : null
            }
          />
        ) : null}
        {shouldShowAnonymousUserHeader ? (
          <NotesListAnonymousUserHeader
            setIsAnonymousDisplayNameGateOpen={
              setIsAnonymousDisplayNameGateOpen
            }
          />
        ) : null}
        <div
          data-feature-part="NotesBodyScrollRegion"
          className="relative flex flex-auto flex-col min-h-0"
          data-testid="notes-body-scroll-region"
        >
          {parentAnnotationContent}
          {notesComposer}
          {isNotesTitleHidden && shouldShowExportButton ? (
            <div className="flex flex-none justify-end px-2 pb-2">
              {renderExportControl(true)}
            </div>
          ) : null}
          {repliesContent}
        </div>
      </div>
    </AnnotationEditorReferenceSearchProvider>
  );
};
