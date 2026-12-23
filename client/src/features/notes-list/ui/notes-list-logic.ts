import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { ConfirmationDialogPlugin } from "@/features/core/ui/components/confirmation-dialog/confirmation-dialog-plugin";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { TaskQueue } from "@/features/core/utils/tasks";
import type {
  AnnotationEntity,
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { SharedNoteSourceListItem } from "@app/common/features/sharing/types";
import { buildSharedNotesReferenceKey } from "@/features/sharing/types";
import type { AnnotationExportFormat } from "@/features/core/utils/annotation-export";
import type {
  NotesListDependencies,
  NotesListState,
  NotesListProps,
} from "../utils/logic-types";
import type {
  AnnotationRelatedAnnotationsFilter,
  NotesListSourceContext,
  NotesSourceSelection,
} from "../types";
import { getSourceSelectionFromContext } from "../utils/source-selection";
import {
  getContentScopedNotesListState,
  getInitialNotesListState,
  getSharedNoteSourceContextOf,
  getSharedNoteSourcesWithTitle,
  shouldReloadNotesForInputs,
  hasNotesAccessChanged,
  notesAccess,
} from "../utils/notes-list-state";
import type {
  NotesListOperationCore,
  NotesListRequests,
} from "./notes-list-operation-core";
import {
  clearNotesExportCopiedFeedback,
  exportNotesListNotes,
} from "./notes-list-export";
import {
  loadNotesListAuthorProfiles,
  loadNotesListNotes,
  runNotesRead,
  refreshNotesListSharedSources,
  selectNotesListSharedSource,
} from "./notes-list-source-loads";
import {
  retryNotesListUnsavedNotes,
  saveNotesListNote,
} from "./notes-list-note-save";
import {
  hasCachedSharedSourceNotes,
  hasCachedUserNotes,
  hasLoadedSourceNotesInCache,
  resolveNotesContentEntity,
} from "../utils/notes-list-content-cache";
import { DEFAULT_NOTES_EDITOR_ID } from "../types";

export class NotesListLogic extends Logic<
  NotesListDependencies & { initialInputs: NotesListProps },
  NotesListState,
  never,
  { confirmation: ConfirmationDialogPlugin }
> {
  private ready = false;
  private readonly requests: NotesListRequests = {
    notes: new LatestRequest(() => this.signal),
    sharedSources: new LatestRequest(() => this.signal),
    selectedSource: new LatestRequest(() => this.signal),
    reload: new LatestRequest(() => this.signal),
  };
  private readonly exportQueue = new TaskQueue();

  private readonly requestedAuthorProfileKeys = new Set<string>();
  private readonly sharedSourceSelection = {
    initializedPublicToken: null as string | null,
    readerChoices: 0,
  };
  private readonly exportFeedback: NotesListOperationCore["exportFeedback"] = {
    timeout: null,
  };
  private readonly operations: NotesListOperationCore = {
    deps: this.deps,
    getSignal: () => this.signal,
    getState: () => this.state,
    setState: (state) => this.setState(state),
    getInputs: () => this.currentInputs,
    executeTask: (name, task) => this.executeTask(name, task),
    resolveContentEntity: (id) => this.resolveContentEntityByAnyId(id),
    getSelectedSharedResourceId: () => this.getSelectedSharedResourceId(),
    getSelectedSharedNoteSource: () => this.getSelectedSharedNoteSource(),
    getWritableSelectedSharedResourceId: () =>
      this.getWritableSelectedSharedResourceId(),
    getSelectedReferenceCacheKey: () => this.getSelectedReferenceCacheKey(),
    setEditMode: (id, mode) => this.setEditMode(id, mode),
    getResolvedContentEntityId: () => this.getResolvedContentEntityId(),
    isCurrentContentEntityAnnotation: () =>
      this.isCurrentContentEntityAnnotation(),
    getPublicTokenForNotesLoad: () => this.getPublicTokenForNotesLoad(),
    hasCachedSelectedSharedNotes: (sharedResourceId) =>
      this.hasCachedSelectedSharedNotesForCurrentContent(sharedResourceId),
    requests: this.requests,
    sharedSourceSelection: this.sharedSourceSelection,
    requestedAuthorProfileKeys: this.requestedAuthorProfileKeys,
    exportQueue: this.exportQueue,
    exportFeedback: this.exportFeedback,
  };

  private getResolvedContentEntityId = (): string => {
    return (
      this.resolveContentEntityByAnyId(this.currentInputs.contentEntityId)
        ?.id ?? this.currentInputs.contentEntityId
    );
  };

  private resolveContentEntityByAnyId = (id: string): ContentEntity | null =>
    resolveNotesContentEntity(this.deps.globalLogic.state.contentEntities, id);

  private isCurrentContentEntityAnnotation = (): boolean => {
    return (
      this.resolveContentEntityByAnyId(this.getResolvedContentEntityId())
        ?.type === "annotation"
    );
  };

  private getAvailablePublicToken = (): string | undefined => {
    const contentId = this.getResolvedContentEntityId();
    const sourceContextToken =
      this.currentInputs.sourceContext?.publicToken?.trim();
    const cachedToken =
      this.deps.globalLogic.state.publicTokenByContentEntityId?.[
        contentId
      ]?.trim();
    return sourceContextToken || cachedToken || undefined;
  };

  private hasSharedNoteSourcesForCurrentContent = (): boolean => {
    if (this.isCurrentContentEntityAnnotation()) {
      return this.state.sharedNoteSources.length > 0;
    }

    const contentId = this.getResolvedContentEntityId();
    if (this.state.sharedNoteSourcesContentEntityId === contentId) {
      return this.state.sharedNoteSources.length > 0;
    }

    return this.state.sharedNoteSourcesByContentEntityId[contentId]?.length > 0;
  };

  private shouldDiscoverSharedSourcesWithPublicToken = (
    selectedSource: NotesSourceSelection,
  ): boolean => {
    return (
      selectedSource.type === "my" &&
      !!this.currentInputs.sourceContext?.publicToken?.trim() &&
      !this.currentInputs.sourceContext?.sharedResourceId?.trim() &&
      !this.hasSharedNoteSourcesForCurrentContent()
    );
  };

  private getPublicTokenForNotesLoad = (): string | null | undefined => {
    const publicToken = this.getAvailablePublicToken();
    const currentUserId = this.deps.globalLogic.state.user?.id;
    const hasAuthSession = this.deps.globalLogic.state.hasAuthSession === true;

    if (!publicToken) {
      return undefined;
    }

    if (currentUserId || hasAuthSession) {
      return null;
    }

    return publicToken;
  };

  protected onInputsChange(previous: NotesListProps): void {
    if (
      this.ready &&
      shouldReloadNotesForInputs(previous, this.currentInputs)
    ) {
      void this.reloadNotesForCurrentProps(
        hasNotesAccessChanged(previous, this.currentInputs),
      );
    }
  }

  constructor(deps: NotesListDependencies & { initialInputs: NotesListProps }) {
    super({
      deps,
      plugins: { confirmation: () => new ConfirmationDialogPlugin({}) },
      initialState: getInitialNotesListState(deps.initialInputs),
    });
  }

  protected async onCleanup() {
    this.ready = false;
    clearNotesExportCopiedFeedback(this.exportFeedback);
  }

  protected async onInitialize() {
    this.ready = true;
    await this.reloadNotesForCurrentProps();
  }

  private async reloadNotesForCurrentProps(accessChanged = false) {
    const signal = this.requests.reload.start();
    this.requests.notes.cancel();
    this.requests.sharedSources.cancel();
    this.requests.selectedSource.cancel();
    if (accessChanged) {
      this.sharedSourceSelection.initializedPublicToken = null;
      this.setState({
        sharedNoteSources: [],
        sharedNoteSourcesByContentEntityId: {},
        sharedNoteSourcesContentEntityId: null,
      });
    }
    const selectedSource = getSourceSelectionFromContext(
      this.currentInputs.sourceContext,
    );
    const canRestoreFromCache =
      !accessChanged && this.canRestoreCurrentContentFromCache(selectedSource);

    this.syncContentScopedStateFromDeps({
      selectedSource,
      preserveLoadState: canRestoreFromCache,
    });
    this.setState({
      loadedAccess: canRestoreFromCache
        ? notesAccess(this.currentInputs)
        : !accessChanged &&
            this.state.loadedAccess?.contentEntityId ===
              this.currentInputs.contentEntityId
          ? this.state.loadedAccess
          : null,
      restoreUnsavedNotesState: "running",
      restoreUnsavedNotesError: null,
      notesLoadState: "pristine",
      notesLoadError: null,
    });
    await runNotesRead({
      core: this.operations,
      signal,
      name: "Error restoring unsaved notes",
      read: () =>
        this.deps.globalLogic.loadUnsavedAnnotationSavesFromLocalStorage(),
      success: () => this.setState({ restoreUnsavedNotesState: "success" }),
      failure: (message) =>
        this.setState({
          restoreUnsavedNotesState: "error",
          restoreUnsavedNotesError: message,
        }),
    });
    if (
      signal.aborted ||
      this.state.selectedSource !== selectedSource ||
      this.state.restoreUnsavedNotesState !== "success"
    )
      return;
    if (canRestoreFromCache) {
      await this.refreshSharedNoteSourcesForCurrentContent();
      return;
    }
    await this.loadNotes({ force: true });
  }

  private syncContentScopedStateFromDeps = (params?: {
    selectedSource?: NotesSourceSelection;
    preserveLoadState?: boolean;
  }) => {
    const nextState = getContentScopedNotesListState({
      state: this.state,
      selectedSource:
        params?.selectedSource ??
        getSourceSelectionFromContext(this.currentInputs.sourceContext),
      contentEntityId: this.getResolvedContentEntityId(),
      isAnnotationTarget: this.isCurrentContentEntityAnnotation(),
      preserveLoadState: params?.preserveLoadState === true,
    });
    clearNotesExportCopiedFeedback(this.exportFeedback);
    this.setState(nextState);
  };

  private canRestoreCurrentContentFromCache = (
    selectedSource: NotesSourceSelection,
  ): boolean => {
    if (
      this.currentInputs.forceLoadRequestKey != null ||
      this.getPublicTokenForNotesLoad() ||
      this.currentInputs.sourceContext?.publicNoteId
    ) {
      return false;
    }

    // Another user may have added a reply or quote since this annotation
    // relationship context was cached.
    if (this.isCurrentContentEntityAnnotation()) {
      return false;
    }

    if (this.shouldDiscoverSharedSourcesWithPublicToken(selectedSource)) {
      return false;
    }

    const contentId = this.getResolvedContentEntityId();
    return hasLoadedSourceNotesInCache({
      cache: this.deps.globalLogic.state,
      contentId,
      contentEntity: this.resolveContentEntityByAnyId(contentId),
      selectedSource,
    });
  };

  private loadNotes = (options?: { force?: boolean }) =>
    loadNotesListNotes(this.operations, options);

  refreshSharedNoteSourcesForCurrentContent = () =>
    refreshNotesListSharedSources(this.operations);

  private hasCachedMyNotesForCurrentContent = (): boolean => {
    const contentId = this.getResolvedContentEntityId();
    return hasCachedUserNotes({
      cache: this.deps.globalLogic.state,
      contentId,
      contentEntity: this.resolveContentEntityByAnyId(contentId),
      userId: this.deps.globalLogic.state.user?.id,
    });
  };

  private hasCachedSelectedSharedNotesForCurrentContent = (
    sharedResourceId: string,
  ): boolean =>
    !this.getPublicTokenForNotesLoad() &&
    !this.currentInputs.sourceContext?.publicNoteId &&
    hasCachedSharedSourceNotes({
      cache: this.deps.globalLogic.state,
      contentId: this.getResolvedContentEntityId(),
      sharedResourceId,
    });

  getSelectedReferenceCacheKey = (): string => {
    const contentId = this.getResolvedContentEntityId();
    if (this.state.selectedSource.type === "sharedResource") {
      return buildSharedNotesReferenceKey({
        sharedResourceId: this.state.selectedSource.sharedResourceId,
        contentId,
      });
    }

    return contentId;
  };

  getSelectedSharedNoteSource = (
    state = this.state,
  ): SharedNoteSourceListItem | undefined => {
    const selectedSource = state.selectedSource;
    if (selectedSource.type !== "sharedResource") {
      return undefined;
    }

    return state.sharedNoteSources.find(
      (source) => source.sharedResourceId === selectedSource.sharedResourceId,
    );
  };

  updateSharedNoteSourceTitle = (
    sharedResourceId: string,
    title?: string | null,
  ) => {
    this.setState(
      getSharedNoteSourcesWithTitle({
        state: this.state,
        sharedResourceId,
        title,
      }),
    );
  };

  getSharedNoteSourceContext = (
    sharedResourceId: string,
    state = this.state,
  ): NotesListSourceContext =>
    getSharedNoteSourceContextOf(state.sharedNoteSources, sharedResourceId);

  getSelectedSharedResourceId = (): string | undefined => {
    return this.state.selectedSource.type === "sharedResource"
      ? this.state.selectedSource.sharedResourceId
      : undefined;
  };

  getWritableSelectedSharedResourceId = (): string | undefined => {
    const selectedSharedResourceId = this.getSelectedSharedResourceId();
    if (!selectedSharedResourceId) {
      return undefined;
    }

    const selectedSharedSource = this.getSelectedSharedNoteSource();
    if (selectedSharedSource?.currentUserRole === "viewer") {
      return undefined;
    }

    return selectedSharedResourceId;
  };

  setSourceDropdownOpen = (isOpen: boolean) => {
    this.setState({ isSourceDropdownOpen: isOpen });
  };

  setExportDropdownOpen = (isOpen: boolean) => {
    this.setState({ isExportDropdownOpen: isOpen });
  };

  setAnnotationRelatedAnnotationsFilter = (
    annotationRelatedAnnotationsFilter: AnnotationRelatedAnnotationsFilter,
  ) => {
    this.setState({ annotationRelatedAnnotationsFilter });
  };

  /**
   * Handles the replies/quotes toggle: picking the current value again
   * switches to the other one.
   */
  applyAnnotationRelatedAnnotationsToggleValue = (value: unknown): void => {
    const current = this.state.annotationRelatedAnnotationsFilter;
    const selected = value ?? current;
    if (selected !== "replies" && selected !== "quotes") {
      return;
    }
    this.setAnnotationRelatedAnnotationsFilter(
      selected === current
        ? current === "replies"
          ? "quotes"
          : "replies"
        : selected,
    );
  };

  retryUnsavedNotes = (noteIds: AnnotationEntity["id"][]) =>
    retryNotesListUnsavedNotes(this.operations, noteIds);

  private beginSourceSelection() {
    this.sharedSourceSelection.readerChoices++;
    this.requests.notes.cancel();
    this.requests.selectedSource.cancel();
    if (this.state.notesLoadState === "running")
      this.setState({ notesLoadState: "pristine" });
  }

  selectMyNotes = async () => {
    this.beginSourceSelection();
    this.setState({
      selectedSource: { type: "my" },
      isSourceDropdownOpen: false,
      selectedSharedSourceNotesLoadState: "pristine",
    });
    if (this.state.loadedAccess && this.hasCachedMyNotesForCurrentContent()) {
      return;
    }
    if (this.isCurrentContentEntityAnnotation()) {
      await this.loadNotes();
      return;
    }
    await this.loadNotes({ force: true });
  };

  selectSharedNoteSource = (sharedResourceId: string) => {
    this.beginSourceSelection();
    return selectNotesListSharedSource(this.operations, sharedResourceId);
  };

  loadCollaborativeAuthorProfiles = (notes: AnnotationEntity[]) =>
    loadNotesListAuthorProfiles(this.operations, notes);

  openNestedNotes = (
    contentEntityId: string,
    onOpenNestedNotes:
      | ((
          contentEntityId: string,
          sourceContext?: NotesListSourceContext,
        ) => void)
      | undefined,
  ): void => {
    const nestedNotesSourceContext = this.getNestedNotesSourceContext();
    if (nestedNotesSourceContext) {
      onOpenNestedNotes?.(contentEntityId, nestedNotesSourceContext);
      return;
    }
    onOpenNestedNotes?.(contentEntityId);
  };

  getNestedNotesSourceContext = (
    state = this.state,
  ): NotesListSourceContext | undefined => {
    const selectedSharedSource = this.getSelectedSharedNoteSource(state);
    if (selectedSharedSource == null) {
      return undefined;
    }

    return this.getSharedNoteSourceContext(
      selectedSharedSource.sharedResourceId,
      state,
    );
  };

  exportVisibleNotes = (
    format: AnnotationExportFormat,
    notes: AnnotationEntity[],
  ) => exportNotesListNotes(this.operations, format, notes);

  saveNote = (props: Parameters<typeof saveNotesListNote>[1]) =>
    Effect.runPromise(saveNotesListNote(this.operations, props));

  cancelNoteEdit = (id?: string) => {
    if (id) {
      this.setEditMode(id, "view");
      this.setState({
        editingEnabled: { ...this.state.editingEnabled, [id]: false },
      });
    }
    const activeEditorId = this.deps.globalLogic.getActiveEditor();
    if (activeEditorId) {
      activeEditorId.cancelEdit();
    }
    if (activeEditorId?.getEditorId() === DEFAULT_NOTES_EDITOR_ID) {
      activeEditorId?.clearContent();
    }
  };

  deleteNote = async (id: string) => {
    if (
      !(await this.plugins.confirmation.request({
        title: "Delete note",
        description: "Are you sure you want to delete this note?",
        confirmLabel: "Delete",
      }))
    ) {
      return;
    }
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the confirmed note deletion finishes also after the notes list closes.
    await this.deps.globalLogic.deleteAnnotation(id);
  };

  setEditMode = (id: string, mode: "edit" | "view") => {
    this.setState({ editModes: { ...this.state.editModes, [id]: mode } });
  };

  setSearchOpen = (id: string, isOpen: boolean) => {
    this.deps.globalLogic.setActiveEditorId(`notes-list-${id}`);

    this.setState({
      isSearchOpen: { ...this.state.isSearchOpen, [id]: isOpen },
    });
  };

  setTagPickerOpen = (id: string, isOpen: boolean) => {
    this.deps.globalLogic.setActiveEditorId(`notes-list-${id}`);

    this.setState({
      isTagPickerOpen: { ...this.state.isTagPickerOpen, [id]: isOpen },
    });
  };

  handleSearchSelect = (editorId: string, entity: ContentEntity) => {
    let contentId = entity.id;

    const editor = this.deps.globalLogic.getEditor(`notes-list-${editorId}`);
    if (!editor) {
      return;
    }

    try {
      editor.addMention({
        contentId,
      });
    } catch (error) {
      this.deps.services.logger.error("error adding mention", { error });
    }
    this.setSearchOpen(editorId, false);
  };

  handleTagSelect = (editorId: string, tag: TagEntity) => {
    const editor = this.deps.globalLogic.getEditor(`notes-list-${editorId}`);
    if (!editor) {
      return;
    }

    try {
      editor.addMention({
        contentId: tag.id,
        tagId: tag.id,
      });
    } catch (error) {
      this.deps.services.logger.error("error adding tag", { error });
    }
    this.setTagPickerOpen(editorId, false);
  };

  setNotePrivate = async (
    noteId: AnnotationEntity["id"],
    isPrivate: boolean,
  ) => {
    const sharedResourceId = this.getWritableSelectedSharedResourceId();

    await this.deps.globalLogic.setNotePrivate(noteId, isPrivate, {
      sharedResourceId,
    });
  };

  /**
   * Handles the private/shared toggle: picking the current value again
   * switches to the other one.
   */
  applyNotePrivacyToggleValue = (
    note: AnnotationEntity,
    value: unknown,
  ): void => {
    const current = note.private === true ? "private" : "shared";
    const selected = value ?? current;
    if (selected !== "private" && selected !== "shared") {
      return;
    }
    const next =
      selected === current
        ? current === "private"
          ? "shared"
          : "private"
        : selected;
    void this.setNotePrivate(note.id, next === "private");
  };

  enableEditing = (id: string) => {
    this.setState({
      editingEnabled: { ...this.state.editingEnabled, [id]: true },
    });
  };
}
