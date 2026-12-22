import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import type { DashboardRoute, ExtUIContextType } from "@/ui-scripts/types";
import type { DashboardViewType } from "../utils/get-dashboard-view-state";
import { buildAuthPath } from "@/features/auth/utils/post-auth-path";
import type {
  NotesListSourceContext,
  NotesSidebarSection,
} from "@/features/notes-list/types";
import { DEFAULT_NOTES_EDITOR_ID } from "@/features/notes-list/editor-ids";
import type {
  AnnotationEntity,
  ContentEntity,
  ContentEntityReference,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { resolveContentEntityByAnyId } from "@/features/global-ui-state/ui/base-logic";
import type {
  DashboardNotesRequest,
  DashboardSelectorNotesRequest,
} from "../event-router";
import { type DashboardStateCachePatch } from "../state-cache";
import { uploadDashboardDroppedFiles } from "./dashboard-dropped-files-upload";
import {
  type ColumnType,
  type DashboardInitialActiveSidebarState,
  type DashboardSidebarMode,
  type PersistedDashboardSurfaceLayoutState,
  clampDashboardLockedSidebarWidth,
  getDefaultDashboardActiveSidebarState,
} from "../utils/dashboard-persisted-layout";

export interface DashboardState {
  logoutState: TaskState;
  logoutError: string | null;
  columnOrder: ColumnType[];
  showNotes: boolean;
  showSettings: boolean;
  selectedContentId?: string;
  notesContentStack: string[];
  notesSourceContextByContentEntityId: Record<string, NotesListSourceContext>;
  notesForceLoadRequestKeyByContentEntityId: Record<string, number>;
  initialEditNoteId?: string;
  initialNotesSidebarSection?: NotesSidebarSection;
  draggedType: ColumnType | null;
  aiChatWidth: number;
  showAIChat: boolean;
  activeSidebarIsOpen: boolean;
  activeSidebarMode: DashboardSidebarMode;
  activeSidebarWidth: number;
  activeSidebarPointerHasEnteredOverlay: boolean;
  activeSidebarShouldAnimate: boolean;
  isFileDragActive: boolean;
  pendingImageUploads: number;
  activeRoute: DashboardRoute;
}

export type DashboardDependencies = Pick<
  ExtUIContextType,
  "services" | "bgModules" | "storage" | "globalLogic"
>;

export interface DashboardProps extends Omit<
  ExtUIContextType,
  keyof DashboardDependencies | "globalState"
> {
  context?: "dashboard" | "sidebar";
  dashboardViewType?: DashboardViewType;
  initialActiveSidebarState?: DashboardInitialActiveSidebarState;
  initialDashboardSideColumnWidth?: number;
  initialRoute?: DashboardRoute;
  /** The ID of the signed-in user. */
  currentUserId?: string;
}

export class DashboardLogic extends Logic<
  DashboardDependencies & { initialInputs: DashboardProps },
  DashboardState
> {
  private activeImageUploadCount = 0;
  constructor(deps: DashboardDependencies & { initialInputs: DashboardProps }) {
    const props = deps.initialInputs;

    const activeSidebarState =
      props.initialActiveSidebarState ??
      getDefaultDashboardActiveSidebarState();

    super({
      deps,

      initialState: {
        logoutState: "pristine",
        logoutError: null,
        columnOrder: ["search", "agent-chat"],
        showNotes: props.initialRoute === "notes",
        showSettings: props.initialRoute === "settings",
        draggedType: null,
        notesContentStack: [],
        notesSourceContextByContentEntityId: {},
        notesForceLoadRequestKeyByContentEntityId: {},
        initialEditNoteId: undefined,
        initialNotesSidebarSection: undefined,
        aiChatWidth: props.initialDashboardSideColumnWidth ?? 500,
        showAIChat: props.initialRoute === "agent-chat",
        ...activeSidebarState,
        isFileDragActive: false,
        pendingImageUploads: 0,
        activeRoute: props.initialRoute ?? "search",
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.setState({ showAIChat: this.state.activeRoute === "agent-chat" });
  }

  private persistDashboardStateCachePatch(patch: DashboardStateCachePatch) {
    if (this.currentInputs.context === "sidebar") {
      return;
    }

    void this.deps.bgModules.dashboard
      .persistStateCachePatch(patch)
      .catch(() => undefined);
  }

  setAIChatWidth = (width: number) => {
    this.setState({ aiChatWidth: width });
  };

  setActiveSidebarWidth = (width: number) => {
    this.setState({
      activeSidebarWidth: clampDashboardLockedSidebarWidth(width),
    });
  };

  persistActiveSidebarWidth = (width: number) => {
    this.persistDashboardStateCachePatch({
      activeSidebar: {
        width: clampDashboardLockedSidebarWidth(width),
      },
    });
  };

  persistDashboardSurfaceLayout = (
    state: PersistedDashboardSurfaceLayoutState,
  ) => {
    const openRoutes =
      state.secondaryColumn == null
        ? [state.focusedColumn]
        : [state.primaryColumn, state.secondaryColumn];
    this.persistDashboardStateCachePatch({
      routes: {
        openRoutes,
        focusedRoute: state.focusedColumn,
        sideColumnWidthPercent: state.sideColumnWidthPercent,
      },
    });
  };

  persistDashboardRouteState = (state: {
    openRoutes: DashboardRoute[];
    focusedRoute: DashboardRoute;
    sideColumnWidthPercent?: number | null;
  }) => {
    this.persistDashboardStateCachePatch({
      routes: {
        openRoutes: state.openRoutes,
        focusedRoute: state.focusedRoute,
        sideColumnWidthPercent: state.sideColumnWidthPercent ?? null,
      },
    });
  };

  toggleAIChat = () => {
    const nextShowAIChat = !this.state.showAIChat;
    this.setState({ showAIChat: nextShowAIChat });
    this.deps.bgModules.settings.setLocalSetting("showAIChat", nextShowAIChat);
  };

  setShowAIChat = (showAIChat: boolean) => {
    if (this.state.showAIChat === showAIChat) {
      return;
    }

    this.setState({ showAIChat });
    this.deps.bgModules.settings.setLocalSetting("showAIChat", showAIChat);
  };

  previewActiveSidebarOverlay = () => {
    if (this.state.activeSidebarIsOpen) {
      return;
    }

    this.setState({
      activeSidebarIsOpen: true,
      activeSidebarMode: "overlay",
      activeSidebarPointerHasEnteredOverlay: false,
      activeSidebarShouldAnimate: true,
    });
  };

  openActiveSidebarOverlay = () => {
    this.setState({
      activeSidebarIsOpen: true,
      activeSidebarMode: "overlay",
      activeSidebarPointerHasEnteredOverlay: false,
      activeSidebarShouldAnimate: true,
    });
  };

  toggleActiveSidebarLocked = () => {
    if (
      this.state.activeSidebarIsOpen &&
      this.state.activeSidebarMode === "locked"
    ) {
      this.setState({
        activeSidebarIsOpen: false,
        activeSidebarShouldAnimate: true,
      });
      this.persistDashboardStateCachePatch({
        activeSidebar: {
          isOpen: false,
          mode: "locked",
        },
      });
      return;
    }

    this.setState({
      activeSidebarIsOpen: true,
      activeSidebarMode: "locked",
      activeSidebarPointerHasEnteredOverlay: false,
      activeSidebarShouldAnimate: true,
    });
    this.persistDashboardStateCachePatch({
      activeSidebar: {
        isOpen: true,
        mode: "locked",
      },
    });
  };

  toggleActiveSidebarInCurrentMode = () => {
    const nextIsOpen = !this.state.activeSidebarIsOpen;
    const mode = this.state.activeSidebarMode;
    this.setState({
      activeSidebarIsOpen: nextIsOpen,
      activeSidebarPointerHasEnteredOverlay: nextIsOpen
        ? this.state.activeSidebarPointerHasEnteredOverlay
        : false,
      activeSidebarShouldAnimate: true,
    });
    this.persistDashboardStateCachePatch({
      activeSidebar: {
        isOpen: nextIsOpen,
        mode,
      },
    });
  };

  openActiveSidebarInCurrentMode = () => {
    if (this.state.activeSidebarIsOpen) {
      return;
    }

    const mode = this.state.activeSidebarMode;
    this.setState({
      activeSidebarIsOpen: true,
      activeSidebarPointerHasEnteredOverlay: false,
      activeSidebarShouldAnimate: true,
    });
    this.persistDashboardStateCachePatch({
      activeSidebar: {
        isOpen: true,
        mode,
      },
    });
  };

  toggleActiveSidebarMode = () => {
    const mode =
      this.state.activeSidebarMode === "overlay" ? "locked" : "overlay";

    this.setState({
      activeSidebarIsOpen: true,
      activeSidebarMode: mode,
      activeSidebarPointerHasEnteredOverlay: false,
      activeSidebarShouldAnimate: true,
    });
    this.persistDashboardStateCachePatch({
      activeSidebar: {
        isOpen: true,
        mode,
      },
    });
  };

  toggleActiveSidebarFromActionBar = () => {
    if (
      this.state.activeSidebarIsOpen &&
      this.state.activeSidebarMode === "overlay"
    ) {
      this.toggleActiveSidebarLocked();
      return;
    }

    this.toggleActiveSidebarInCurrentMode();
  };

  closeActiveSidebar = () => {
    if (!this.state.activeSidebarIsOpen) {
      return;
    }

    this.setState({
      activeSidebarIsOpen: false,
      activeSidebarPointerHasEnteredOverlay: false,
      activeSidebarShouldAnimate: true,
    });
    this.persistDashboardStateCachePatch({
      activeSidebar: {
        isOpen: false,
        mode: this.state.activeSidebarMode,
      },
    });
  };

  hideActiveSidebar = () => {
    if (!this.state.activeSidebarIsOpen) {
      return;
    }

    this.setState({
      activeSidebarIsOpen: false,
      activeSidebarPointerHasEnteredOverlay: false,
      activeSidebarShouldAnimate: false,
    });
  };

  markActiveSidebarPointerEntered = () => {
    if (
      !this.state.activeSidebarIsOpen ||
      this.state.activeSidebarMode !== "overlay" ||
      this.state.activeSidebarPointerHasEnteredOverlay
    ) {
      return;
    }

    this.setState({
      activeSidebarPointerHasEnteredOverlay: true,
      activeSidebarShouldAnimate: true,
    });
  };

  closeActiveSidebarOverlayPreview = () => {
    if (
      !this.state.activeSidebarIsOpen ||
      this.state.activeSidebarMode !== "overlay" ||
      !this.state.activeSidebarPointerHasEnteredOverlay
    ) {
      return;
    }

    this.setState({
      activeSidebarIsOpen: false,
      activeSidebarPointerHasEnteredOverlay: false,
      activeSidebarShouldAnimate: true,
    });
  };

  handleSwap = () => {
    this.setState({
      columnOrder: [this.state.columnOrder[1], this.state.columnOrder[0]],
    });
  };

  onDragStart = (type: ColumnType) => {
    this.setState({ draggedType: type });
  };

  onDrop = (type: ColumnType) => {
    if (this.state.draggedType && this.state.draggedType !== type) {
      this.handleSwap();
    }
    this.setState({ draggedType: null });
  };

  setFileDragActive = (isFileDragActive: boolean) => {
    if (this.state.isFileDragActive === isFileDragActive) {
      return;
    }

    this.setState({ isFileDragActive });
  };

  setActiveRoute = (activeRoute: DashboardRoute) => {
    if (this.state.activeRoute === activeRoute) {
      return;
    }

    this.setState({ activeRoute });
  };

  private syncPendingImageUploads() {
    this.setState({
      pendingImageUploads: this.activeImageUploadCount,
    });
  }

  private addActiveImageUploads = (count: number) => {
    this.activeImageUploadCount += count;
    this.syncPendingImageUploads();
  };

  private removeActiveImageUploads = (count: number) => {
    this.activeImageUploadCount = Math.max(
      0,
      this.activeImageUploadCount - count,
    );
    this.syncPendingImageUploads();
  };

  uploadDroppedFiles = (files: FileList | File[], expectedUserId?: string) =>
    uploadDashboardDroppedFiles(
      {
        bgModules: this.deps.bgModules,
        globalLogic: this.deps.globalLogic,
        getEvents: () => this.currentInputs.events,
        addActiveImageUploads: this.addActiveImageUploads,
        removeActiveImageUploads: this.removeActiveImageUploads,
      },
      files,
      expectedUserId,
    );

  setShowNotes = (showNotes: boolean) => {
    this.setState({
      showNotes,
      showSettings: false,
      activeRoute: showNotes ? "notes" : this.state.activeRoute,
      selectedContentId: showNotes ? this.state.selectedContentId : undefined,
      notesContentStack: showNotes ? this.state.notesContentStack : [],
      notesSourceContextByContentEntityId: showNotes
        ? this.state.notesSourceContextByContentEntityId
        : {},
      notesForceLoadRequestKeyByContentEntityId: showNotes
        ? this.state.notesForceLoadRequestKeyByContentEntityId
        : {},
      initialEditNoteId: showNotes ? this.state.initialEditNoteId : undefined,
      initialNotesSidebarSection: showNotes
        ? this.state.initialNotesSidebarSection
        : undefined,
    });
  };

  showNotesForDashboardRequest = (request: DashboardNotesRequest) => {
    const contentEntityId =
      request.contentEntityId ??
      this.deps.globalLogic.state.currentContentEntity;
    if (contentEntityId == null) {
      this.setState({
        showNotes: true,
        showSettings: false,
        activeRoute: "notes",
        initialEditNoteId: request.initialEditNoteId,
        initialNotesSidebarSection: request.initialSidebarSection,
      });
      return;
    }

    const rootContentEntityId =
      this.getRootContentEntityIdForNotesOpen(contentEntityId);
    const isOpeningNestedAnnotation = rootContentEntityId !== contentEntityId;
    const notesContentStack = isOpeningNestedAnnotation
      ? [rootContentEntityId, contentEntityId]
      : [contentEntityId];

    this.setState({
      showNotes: true,
      showSettings: false,
      activeRoute: "notes",
      selectedContentId: contentEntityId,
      notesContentStack,
      notesSourceContextByContentEntityId: request.sourceContext
        ? {
            ...this.state.notesSourceContextByContentEntityId,
            [contentEntityId]: request.sourceContext,
          }
        : this.state.notesSourceContextByContentEntityId,
      notesForceLoadRequestKeyByContentEntityId: isOpeningNestedAnnotation
        ? this.incrementNotesForceLoadRequestKey(rootContentEntityId)
        : this.state.notesForceLoadRequestKeyByContentEntityId,
      initialEditNoteId: request.initialEditNoteId,
      initialNotesSidebarSection: request.initialSidebarSection,
    });
  };

  openNestedNotes = (
    contentEntityId: string,
    sourceContext?: NotesListSourceContext,
  ) => {
    const currentStack = this.state.notesContentStack;
    const nextStack =
      currentStack[currentStack.length - 1] === contentEntityId
        ? currentStack
        : [...currentStack, contentEntityId];

    this.setState({
      showNotes: true,
      showSettings: false,
      activeRoute: "notes",
      selectedContentId: contentEntityId,
      notesContentStack: nextStack,
      notesSourceContextByContentEntityId: {
        ...this.state.notesSourceContextByContentEntityId,
        ...(sourceContext ? { [contentEntityId]: sourceContext } : {}),
      },
      initialEditNoteId: undefined,
      initialNotesSidebarSection: undefined,
    });
  };

  updateNotesSourceContext = (
    contentEntityId: string,
    sourceContext?: NotesListSourceContext,
  ) => {
    const nextSourceContexts = {
      ...this.state.notesSourceContextByContentEntityId,
    };
    if (sourceContext == null) {
      delete nextSourceContexts[contentEntityId];
    } else {
      nextSourceContexts[contentEntityId] = sourceContext;
    }

    this.setState({
      notesSourceContextByContentEntityId: nextSourceContexts,
    });
  };

  navigateBackFromNotes = () => {
    if (this.state.notesContentStack.length > 1) {
      const nextStack = this.state.notesContentStack.slice(0, -1);
      this.setState({
        selectedContentId: nextStack[nextStack.length - 1],
        notesContentStack: nextStack,
        initialEditNoteId: undefined,
      });
      return;
    }

    this.setShowNotes(false);
  };

  isNotesEditorDirty = (): boolean => {
    const editors = this.deps.globalLogic.getEditorRefs();
    return Object.entries(editors).some(([id, ref]) => {
      if (!ref || !id.startsWith("notes-list-")) {
        return false;
      }
      if (id === DEFAULT_NOTES_EDITOR_ID) {
        return !ref.isEmpty();
      }
      return ref.isEditable();
    });
  };

  handleNotesRouteBack = (params: { openSearch: () => void }) => {
    if (this.isNotesEditorDirty()) {
      return;
    }

    if (this.state.notesContentStack.length > 1) {
      this.navigateBackFromNotes();
      return;
    }

    params.openSearch();
  };

  private getRootContentEntityIdForNotesOpen = (
    contentEntityId: string,
  ): string => {
    const contentEntity = this.resolveCachedContentEntity(contentEntityId);
    if (contentEntity?.type !== "annotation") {
      return contentEntityId;
    }

    return (
      this.getAnnotationRootReferenceId(contentEntity, new Set()) ??
      contentEntityId
    );
  };

  private resolveCachedContentEntity = (
    contentEntityId: string,
  ): ContentEntity | null => {
    return (
      resolveContentEntityByAnyId(
        {
          contentEntities: this.deps.globalLogic?.state.contentEntities ?? {},
        },
        contentEntityId,
      ) ?? null
    );
  };

  private getReferenceCacheKeysForEntity = (contentEntityId: string) => {
    const keys = new Set<string>();
    const addKey = (key?: string) => {
      if (key?.trim()) {
        keys.add(key);
      }
    };

    addKey(contentEntityId);

    const contentEntities = this.deps.globalLogic?.state.contentEntities ?? {};
    const entity = resolveContentEntityByAnyId(
      { contentEntities },
      contentEntityId,
    );

    addKey(entity?.id);

    return [...keys];
  };

  private getCachedReferencesForEntity = (
    contentEntityId: string,
  ):
    | {
        contentEntityIds: ContentEntityReference[];
      }
    | undefined => {
    const referencesByContentEntityId =
      this.deps.globalLogic?.state.referencesByContentEntityId ?? {};

    for (const key of this.getReferenceCacheKeysForEntity(contentEntityId)) {
      const references = referencesByContentEntityId[key];
      if (references) {
        return references;
      }
    }

    return undefined;
  };

  private getAnnotationRootReferenceId = (
    annotation: AnnotationEntity,
    visitedAnnotationIds: Set<string>,
  ): string | undefined => {
    if (visitedAnnotationIds.has(annotation.id)) {
      return undefined;
    }
    visitedAnnotationIds.add(annotation.id);

    const cachedReferenceIds =
      this.getCachedReferencesForEntity(annotation.id)
        ?.contentEntityIds.filter((reference) => reference.type !== "reply")
        .map((reference) => reference.id) ?? [];
    const referenceIds = [
      ...new Set([
        ...cachedReferenceIds,
        ...(annotation.reference_content_ids ?? []),
      ]),
    ];

    for (const referenceId of referenceIds) {
      const rootReferenceId = this.resolveRootReferenceCandidate(
        referenceId,
        visitedAnnotationIds,
      );
      if (rootReferenceId != null) {
        return rootReferenceId;
      }
    }

    return undefined;
  };

  private resolveRootReferenceCandidate = (
    referenceId: string,
    visitedAnnotationIds: Set<string>,
  ): string | undefined => {
    const referencedEntity = this.resolveCachedContentEntity(referenceId);
    if (!referencedEntity) {
      return undefined;
    }

    if (referencedEntity.type === "annotation") {
      return this.getAnnotationRootReferenceId(
        referencedEntity as AnnotationEntity,
        visitedAnnotationIds,
      );
    }

    if (referencedEntity.type === "selector") {
      return (referencedEntity as SelectorEntity).target_id;
    }

    return referencedEntity.id;
  };

  private incrementNotesForceLoadRequestKey = (
    contentEntityId: string,
  ): Record<string, number> => {
    return {
      ...this.state.notesForceLoadRequestKeyByContentEntityId,
      [contentEntityId]:
        (this.state.notesForceLoadRequestKeyByContentEntityId[
          contentEntityId
        ] ?? 0) + 1,
    };
  };

  setShowSettings = (
    showSettings: boolean,
    options?: { preserveNotes?: boolean; preserveActiveRoute?: boolean },
  ) => {
    this.setState({
      showSettings,
      showNotes: options?.preserveNotes === true ? this.state.showNotes : false,
      activeRoute:
        showSettings && options?.preserveActiveRoute !== true
          ? "settings"
          : this.state.activeRoute,
    });
  };

  private getAnnotationIdsForSelector = (selectorId: string): string[] => {
    return (
      this.deps.globalLogic?.plugins.highlightAnchoring
        .findAnnotationsBySelectorId(selectorId)
        .map((annotation) => annotation.id) ?? []
    );
  };

  viewNoteForSelector = (request: DashboardSelectorNotesRequest) => {
    const annotationId = this.getAnnotationIdsForSelector(
      request.selectorId,
    )[0];
    if (annotationId == null) {
      return;
    }

    this.showNotesForDashboardRequest({
      contentEntityId: annotationId,
    });
  };

  deleteNotesForSelector = async (request: DashboardSelectorNotesRequest) => {
    const annotationIds = this.getAnnotationIdsForSelector(request.selectorId);
    if (annotationIds.length === 0) {
      return;
    }

    const globalLogicWithDelete = this.deps
      .globalLogic as typeof this.deps.globalLogic & {
      deleteAnnotation?: (id: AnnotationEntity["id"]) => Promise<void>;
    };

    for (const annotationId of annotationIds) {
      await globalLogicWithDelete.deleteAnnotation?.(annotationId);
    }
  };

  logout = async () => {
    let failure: { error: unknown } | undefined;
    await this.executeTask("logout", async () => {
      try {
        await this.deps.bgModules.auth.signOut();
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: sign-out finishes with the move to the sign-in page also after the dashboard closes.
        window.location.replace(buildAuthPath(window.location.search));
      } catch (error) {
        failure = { error };
        throw error;
      }
    });
    if (failure) throw failure.error;
  };
}
