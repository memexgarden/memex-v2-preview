import { MessagePanel } from "@/features/core/ui/components/message-panel";
import { NotesListLogic } from "../notes-list-logic";
import type { NamedEntityAssociation } from "@app/common/features/named-entities/types";
import { useUIContext } from "@/ui-scripts/context-provider";
import {
  type SearchResultCardOverrides,
  type SearchResultEntity,
} from "@/ui-scripts/ui-capabilities";
import type { DashboardViewType } from "@/features/dashboard/utils/get-dashboard-view-state";
import { CommentIcon } from "@/features/icons";
import type { ComponentProps } from "react";
import type { Props } from "./notes-list-props";
import { NotesListLoadingState } from "./notes-list-loading-state";
import {
  NamedEntityAssociationsPanel,
  type NamedEntityFeedbackSubmitter,
} from "./named-entity-associations-panel";
const NOTES_LIST_RESULTS_GAP_PX = 2;
const NOTES_LIST_MAX_MOUNTED_RESULT_ITEMS = 15;

type SearchCapability = ReturnType<
  typeof useUIContext
>["uiCapabilities"]["search"];

const EmptyNotesPlaceholder = () => (
  <MessagePanel
    size="compact"
    icon={<CommentIcon />}
    title="No notes yet"
    subtitle="Start typing above to add your first note"
  />
);

export const NotesListParentAnnotation = (props: {
  displayContext: Props["displayContext"];
  SearchComponent: SearchCapability["SearchComponent"];
  selectedNotesRenderKey: string;
  dashboardCardViewType: DashboardViewType | undefined;
  annotationReferenceSuppressionContentEntityId: string | undefined;
  suppressedAnnotationReferenceEntityIds: string[];
  handleOpenNestedNotes: (contentEntityId: string) => void;
  getResultCardOverrides: (
    entity: SearchResultEntity,
  ) => SearchResultCardOverrides | undefined;
  isResultEntityEditable: (entity: SearchResultEntity) => boolean;
  logic: NotesListLogic;
  resolvedContentEntityId: string;
  parentAnnotationContentEntitySetLoadState: "success" | "running";
  isSingleNoteCard: boolean;
}) => {
  const {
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
    parentAnnotationContentEntitySetLoadState,
    isSingleNoteCard,
  } = props;
  return (
    <div
      data-feature-part="ParentAnnotationContainer"
      className="flex flex-none min-h-0 pt-2.5 w-full"
      data-testid="notes-parent-annotation-container"
    >
      <SearchComponent
        contentEntitySet={{
          key: `${selectedNotesRenderKey}:parent`,
          ids: [resolvedContentEntityId],
          updateMode: "patch",
        }}
        contentEntitySetLoadState={parentAnnotationContentEntitySetLoadState}
        hideSearchChrome
        hideEndOfResultsFooter
        displayContext={props.displayContext}
        resultCardEditorContext="notes"
        resultsListGapPx={NOTES_LIST_RESULTS_GAP_PX}
        maxMountedVirtualResultItems={NOTES_LIST_MAX_MOUNTED_RESULT_ITEMS}
        dashboardViewType={dashboardCardViewType}
        renderNotesInline={false}
        disableResultsScroll
        currentContentEntityId={annotationReferenceSuppressionContentEntityId}
        suppressedAnnotationReferenceEntityIds={
          suppressedAnnotationReferenceEntityIds
        }
        relatedContentTypes={["annotation"]}
        onOpenNotes={handleOpenNestedNotes}
        getResultCardOverrides={getResultCardOverrides}
        isResultEntityEditable={isResultEntityEditable}
        onDeleteResultEntity={(entityId) => logic.deleteNote(entityId)}
        forceExpandedContentEntityIds={
          isSingleNoteCard ? [resolvedContentEntityId] : undefined
        }
        overrideChatThreadClick
        forceSingleColumnCards
        fullWidthSingleColumnCards={isSingleNoteCard}
        disableResultCardActions={isSingleNoteCard}
        renderLoadingState={() => <NotesListLoadingState />}
      />
    </div>
  );
};

export const NotesListRepliesContent = (props: {
  displayContext: Props["displayContext"];
  initialEditNoteId: Props["initialEditNoteId"];
  initialEditRequestKey: Props["initialEditRequestKey"];
  SearchComponent: SearchCapability["SearchComponent"];
  selectedNotesRenderKey: string;
  dashboardCardViewType: DashboardViewType | undefined;
  annotationReferenceSuppressionContentEntityId: string | undefined;
  suppressedAnnotationReferenceEntityIds: string[];
  handleOpenNestedNotes: (contentEntityId: string) => void;
  getResultCardOverrides: (
    entity: SearchResultEntity,
  ) => SearchResultCardOverrides | undefined;
  isResultEntityEditable: (entity: SearchResultEntity) => boolean;
  logic: NotesListLogic;
  resolvedContentEntityId: string;
  isNamedEntitiesSection: boolean;
  namedEntityAssociations: NamedEntityAssociation[];
  namedEntityAssociationsLoadState: ComponentProps<
    typeof NamedEntityAssociationsPanel
  >["loadState"];
  namedEntityAssociationsLoadError: ComponentProps<
    typeof NamedEntityAssociationsPanel
  >["loadError"];
  submitNamedEntityFeedback: NamedEntityFeedbackSubmitter;
  shouldShowEmptyNotesPlaceholder: boolean;
  shouldRenderNotesSearchList: boolean;
  isAnnotationRepliesMode: boolean;
  noteIds: string[];
  notesContentEntitySetUpdateMode: "patch" | "reload";
  notesContentEntitySetLoadState: "success" | "running" | "error";
  expandedNewlySavedNoteIds: string[];
}) => {
  const {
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
    isNamedEntitiesSection,
    namedEntityAssociations,
    namedEntityAssociationsLoadState,
    namedEntityAssociationsLoadError,
    submitNamedEntityFeedback,
    shouldShowEmptyNotesPlaceholder,
    shouldRenderNotesSearchList,
    isAnnotationRepliesMode,
    noteIds,
    notesContentEntitySetUpdateMode,
    notesContentEntitySetLoadState,
    expandedNewlySavedNoteIds,
  } = props;
  return isNamedEntitiesSection ? (
    <NamedEntityAssociationsPanel
      contentEntityId={resolvedContentEntityId}
      associations={namedEntityAssociations}
      loadState={namedEntityAssociationsLoadState}
      loadError={namedEntityAssociationsLoadError}
      onSubmitFeedback={submitNamedEntityFeedback}
    />
  ) : shouldShowEmptyNotesPlaceholder ? (
    <div
      data-feature-part="ParentAnnotationContainer"
      className="flex flex-none min-h-0 pt-2.5 w-full"
      data-testid="notes-parent-annotation-container"
    >
      <EmptyNotesPlaceholder />
    </div>
  ) : shouldRenderNotesSearchList ? (
    <div
      data-feature-part="ScopedSearchListContainer"
      className={
        isAnnotationRepliesMode
          ? "flex flex-none min-h-0 w-full"
          : "flex flex-auto min-h-0 w-full"
      }
      data-testid={
        isAnnotationRepliesMode
          ? "notes-replies-container"
          : "notes-scroll-container"
      }
    >
      <SearchComponent
        contentEntitySet={{
          key: selectedNotesRenderKey,
          ids: noteIds,
          updateMode: notesContentEntitySetUpdateMode,
        }}
        contentEntitySetLoadState={notesContentEntitySetLoadState}
        hideSearchChrome
        hideEndOfResultsFooter
        displayContext={props.displayContext}
        resultCardEditorContext="notes"
        resultsListGapPx={NOTES_LIST_RESULTS_GAP_PX}
        maxMountedVirtualResultItems={NOTES_LIST_MAX_MOUNTED_RESULT_ITEMS}
        dashboardViewType={dashboardCardViewType}
        renderNotesInline={false}
        disableResultsScroll={isAnnotationRepliesMode}
        currentContentEntityId={annotationReferenceSuppressionContentEntityId}
        suppressedAnnotationReferenceEntityIds={
          suppressedAnnotationReferenceEntityIds
        }
        relatedContentTypes={["annotation"]}
        onOpenNotes={handleOpenNestedNotes}
        getResultCardOverrides={getResultCardOverrides}
        isResultEntityEditable={isResultEntityEditable}
        onDeleteResultEntity={(entityId) => logic.deleteNote(entityId)}
        initialEditContentEntityId={props.initialEditNoteId}
        initialEditRequestKey={props.initialEditRequestKey}
        forceExpandedContentEntityIds={expandedNewlySavedNoteIds}
        overrideChatThreadClick
        forceSingleColumnCards
        renderLoadingState={() => <NotesListLoadingState />}
      />
    </div>
  ) : null;
};
