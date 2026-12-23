import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { hasNotesAccessChanged } from "../utils/notes-list-state";
import { NotesListLogic } from "./notes-list-logic";
import { type NotesListProps } from "../utils/logic-types";
import { NotesListViewLogic } from "./notes-list-view-logic";
import { getNotesListSectionScope } from "../utils/notes-list-section-scope";
import type { NotesListViewLogicProps } from "../utils/notes-list-view-state";
import { NotesContentEntitiesLogic } from "./notes-content-entities-logic";
import { NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID } from "@app/common/features/feature-flags/types";
import { useFeatureFlag } from "@/features/core/ui/components/feature-flag";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { resolveContentEntityByAnyId } from "@/features/core/utils/content-entity-cache";
import type { Props } from "./notes-list-props";
export function useNotesListLogics(props: Props) {
  const context = useUIContext();
  const canUseNamedEntityIndexing = useFeatureFlag(
    NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
  );

  const globalState = useLogicState(context.globalLogic);
  const referencesByContentEntityId = globalState.referencesByContentEntityId;
  const notesLoadStateByContentEntityId =
    globalState.notesLoadStateByContentEntityId;
  // Only the cache entries the list reads, not the whole cache.
  const { state: notesCacheState } = useLogic({
    LogicClass: NotesContentEntitiesLogic,
    deps: { globalLogic: context.globalLogic },
    inputs: { contentEntityId: props.contentEntityId },
  });
  const contentEntities = notesCacheState.contentEntities;
  const currentUserId = globalState.user?.id;
  const currentUserName = globalState.user?.name;
  const hasAuthSession = globalState.hasAuthSession;
  const currentUserPublicProfileLoadState =
    globalState.currentUserPublicProfileLoadState;
  const publicUserProfilesById = globalState.publicUserProfilesById;
  const resolvedContentEntityByAnyId = resolveContentEntityByAnyId(
    { contentEntities },
    props.contentEntityId,
  );
  const resolvedContentEntityId =
    resolvedContentEntityByAnyId?.id ?? props.contentEntityId;
  const resolvedContentEntity =
    resolvedContentEntityByAnyId ?? contentEntities[resolvedContentEntityId];
  const anonymousUserProfile =
    currentUserId != null ? publicUserProfilesById[currentUserId] : undefined;
  const {
    globalContentEntityId,
    shouldShowNamedEntitiesOption,
    canShareNotes,
  } = getNotesListSectionScope({
    canNavigateBack: props.canNavigateBack,
    displayContext: props.displayContext,
    usesSidebarHeader: props.headerVariant === "sidebar",
    resolvedContentEntity,
    canUseNamedEntityIndexing,
    hasAuthSession,
  });
  const ownedLogicInputs6: NotesListViewLogicProps = {
    initialNewNoteContentPresent: props.initialNewNoteContent != null,
    initialSidebarSection: props.initialSidebarSection,
    dashboardViewType: props.dashboardViewType,
    browserWindow: typeof window === "undefined" ? null : window,
    contentEntityId: props.contentEntityId,
    initialNewNoteContent: props.initialNewNoteContent,
    initialNewNoteContentRequestKey: props.initialNewNoteContentRequestKey,
    resolvedContentEntityId,
    resolvedContentEntity,
    canUseNamedEntityIndexing,
    providedNamedEntityAssociations: props.namedEntityAssociations,
    namedEntityAssociationsSearch: context.bgModules.search,
    hasAuthSession,
    currentUserId,
    currentUserName,
    currentUserPublicProfileLoadState,
    currentUserPublicProfileName: anonymousUserProfile?.name,
    onReferenceSearchStateChange: props.onReferenceSearchStateChange,
    shouldShowNamedEntitiesOption,
    share: {
      canShareNotes,
      globalContentEntityId,
      resolvedContentEntity,
      // The notes Logic starts after the view Logic, so it comes later here.
      refreshSharedNoteSourcesForCurrentContent: () =>
        logic.refreshSharedNoteSourcesForCurrentContent(),
      updateSharedNoteSourceTitle: (sharedResourceId, title) =>
        logic.updateSharedNoteSourceTitle(sharedResourceId, title),
    },
  };
  const { logic: viewLogic, state: viewState } = useLogic({
    LogicClass: NotesListViewLogic,
    deps: {
      globalLogic: context.globalLogic,
      bgModules: context.bgModules,
      services: context.services,
    },
    inputs: ownedLogicInputs6,
  });
  const ownedLogicInputs7: NotesListProps = {
    events: context.events,
    uiCapabilities: context.uiCapabilities,
    shadowRoot: context.shadowRoot,
    contentEntityId: props.contentEntityId,
    sourceContext: props.sourceContext,
    forceLoadRequestKey: props.forceLoadRequestKey,
    currentUserId,
    hasAuthSession,
    cachedPublicToken:
      globalState.publicTokenByContentEntityId[resolvedContentEntityId],
  };
  const { logic, state } = useLogic({
    LogicClass: NotesListLogic,
    deps: {
      services: context.services,
      globalLogic: context.globalLogic,
      bgModules: context.bgModules,
      storage: context.storage,
    },
    inputs: ownedLogicInputs7,
  });
  // A render can see new inputs before the Logic starts the next read.
  const canDisplayNotes =
    state.loadedAccess != null &&
    state.loadedAccess.contentEntityId === props.contentEntityId &&
    !hasNotesAccessChanged(state.loadedAccess, ownedLogicInputs7);
  return {
    context,
    canUseNamedEntityIndexing,
    referencesByContentEntityId: canDisplayNotes
      ? referencesByContentEntityId
      : {},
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
  };
}
