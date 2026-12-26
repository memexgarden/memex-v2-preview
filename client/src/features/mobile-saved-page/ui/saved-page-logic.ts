import { Cause, Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type {
  AnnotationEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import { ConfirmationDialogPlugin } from "@/features/core/ui/components/confirmation-dialog";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { MobileSavedPageNativeBridgeServiceInterface } from "../services/types";

interface SavedPageLogicDeps {
  bridge: MobileSavedPageNativeBridgeServiceInterface;
}

interface SavedPageLogicInputs {
  processingRequestId: string | null;
}

interface State {
  view: "saved" | "tags" | "failed";
  retryError: string | null;
  retrySaveError: string | null;
  note: string;
  savedNote: string;
  annotation: AnnotationEntity | null;
  tags: TagEntity[];
  selectedTagIds: string[];
  savedTagIds: string[];
  search: string;
  contentId: string | null;
  loadPageState: TaskState;
  loadPageError: string | null;
  loadTagsState: TaskState;
  loadTagsError: string | null;
  saveNoteState: TaskState;
  saveNoteError: string | null;
  saveTagsState: TaskState;
  saveTagsError: string | null;
  tagsError: string | null;
  backState: TaskState;
  backError: string | null;
  annotateState: TaskState;
  annotateError: string | null;
}

export class SavedPageLogic extends Logic<
  SavedPageLogicDeps & { initialInputs: SavedPageLogicInputs },
  State,
  never,
  { confirmation: ConfirmationDialogPlugin }
> {
  // A submitted save can finish while setState ignores updates during cleanup.
  private page?: {
    saved: Pick<State, "savedNote" | "annotation" | "savedTagIds"> &
      Pick<State, "saveNoteError" | "saveTagsError">;
    annotationId: string;
    pending?: "saveNote" | "saveTags";
  };
  private processingRequestId: string | null = null;
  private pageLoadRequest = new LatestRequest(this.signal);
  private pageLoadSignal?: AbortSignal;
  private resumeTagRead = false;

  constructor(
    deps: SavedPageLogicDeps & { initialInputs: SavedPageLogicInputs },
  ) {
    super({
      deps,
      initialState: {
        view: "saved",
        retryError: null,
        retrySaveError: null,
        note: "",
        savedNote: "",
        annotation: null,
        tags: [],
        selectedTagIds: [],
        savedTagIds: [],
        search: "",
        contentId: null,
        loadPageState: "pristine",
        loadPageError: null,
        loadTagsState: "pristine",
        loadTagsError: null,
        saveNoteState: "pristine",
        saveNoteError: null,
        saveTagsState: "pristine",
        saveTagsError: null,
        tagsError: null,
        backState: "pristine",
        backError: null,
        annotateState: "pristine",
        annotateError: null,
      },
      plugins: { confirmation: () => new ConfirmationDialogPlugin({}) },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.pageLoadRequest = new LatestRequest(this.signal);
    // The hardware back button of the app goes through the same steps as
    // the back button on the screen.
    this.registerCleanup(
      this.deps.bridge.subscribeToBack(() => void this.back()),
    );
    // A restart can restore the old task state before cleanup callbacks run.
    this.signal.addEventListener(
      "abort",
      () => {
        this.resumeTagRead = this.state.loadTagsState === "running";
      },
      { once: true },
    );
    // This short-lived share WebView has no dashboard cache. Only its open
    // picker needs the account tag list, even when the saved page changes.
    if (this.resumeTagRead && this.state.view === "tags") void this.loadTags();
    const { processingRequestId } = this.currentInputs;
    if (this.page && processingRequestId === this.processingRequestId) {
      const { pending, saved } = this.page;
      this.setState({
        ...saved,
        loadPageState: "success",
        loadPageError: null,
        saveNoteState: pending === "saveNote" ? "running" : "pristine",
        saveTagsState: pending === "saveTags" ? "running" : "pristine",
      });
      return;
    }
    if (processingRequestId) void this.loadPage(processingRequestId);
  }

  /** The page is loaded once the native save reports its request id. */
  protected onInputsChange(previous: SavedPageLogicInputs): void {
    const { processingRequestId } = this.currentInputs;
    if (
      processingRequestId &&
      processingRequestId !== previous.processingRequestId
    )
      void this.loadPage(processingRequestId);
  }

  private report(error: unknown, context: string): string {
    const message =
      error instanceof Error
        ? error.message
        : "Something went wrong. Please try again.";
    void this.deps.bridge.reportError(message, context).catch(() => undefined);
    return message;
  }

  private confirmDiscard() {
    return this.plugins.confirmation.request({
      title: "Discard note changes?",
      description: "Your changes to this note have not been saved.",
      confirmLabel: "Discard",
    });
  }

  loadPage = async (processingRequestId: string) => {
    if (
      this.processingRequestId === processingRequestId &&
      ((this.state.loadPageState === "running" &&
        this.pageLoadSignal?.aborted === false) ||
        (this.state.loadPageState === "success" && this.state.contentId))
    )
      return;
    const signal = this.pageLoadRequest.start();
    this.pageLoadSignal = signal;
    const previousId = this.processingRequestId;
    this.processingRequestId = processingRequestId;
    if (previousId && previousId !== processingRequestId) {
      this.page = undefined;
      this.setState({
        contentId: null,
        note: "",
        savedNote: "",
        annotation: null,
        selectedTagIds: [],
        savedTagIds: [],
        saveNoteState: "pristine",
        saveNoteError: null,
        saveTagsState: "pristine",
        saveTagsError: null,
      });
    }
    // A replacement read must start before the cancelled one settles.
    if (this.state.loadPageState === "running") {
      this.setState({ loadPageState: "pristine" });
    }
    await this.executeTask("loadPage", () =>
      Effect.tryPromise({
        try: () => this.deps.bridge.loadSavedPage(processingRequestId, signal),
        catch: (error) => error,
      }).pipe(
        Effect.map((page) => {
          if (signal.aborted) return;
          this.page = {
            saved: {
              savedNote: "",
              annotation: null,
              savedTagIds: page.tagIds,
              saveNoteError: null,
              saveTagsError: null,
            },
            annotationId: generateUUID(),
          };
          this.setState({
            contentId: page.contentId,
            ...this.page.saved,
            selectedTagIds: page.tagIds,
          });
        }),
        Effect.catchCause((cause) => {
          if (signal.aborted || Cause.hasInterruptsOnly(cause))
            return Effect.void;
          const error = Cause.squash(cause);
          return Effect.fail(
            new Error(this.report(error, "mobile-saved-page:load"), {
              cause: error,
            }),
          );
        }),
      ),
    );
  };

  retryPage = () => {
    if (this.processingRequestId) void this.loadPage(this.processingRequestId);
  };

  retrySave = async () => {
    this.setState({ retrySaveError: null });
    try {
      await this.deps.bridge.onRetrySave();
    } catch (error) {
      this.setState({
        retrySaveError: this.report(error, "mobile-saved-page:retry-save"),
      });
    }
  };

  resumeQueue = async () => {
    this.setState({ retryError: null });
    try {
      await this.deps.bridge.onResumeQueue();
    } catch (error) {
      this.setState({
        retryError: this.report(error, "mobile-saved-page:resume"),
      });
    }
  };

  loadTags = () => {
    const { signal } = this;
    return this.executeTask("loadTags", () =>
      Effect.gen({ self: this }, function* () {
        this.setState({ tagsError: null });
        const tags = yield* Effect.tryPromise({
          try: () => this.deps.bridge.loadSavedPageTags(signal),
          catch: (error) => error,
        }).pipe(
          Effect.mapError((error) => {
            if (signal.aborted) return error;
            const message = this.report(error, "mobile-saved-page:tags-load");
            this.setState({ tagsError: message });
            return new Error(message, { cause: error });
          }),
        );
        if (!signal.aborted) this.setState({ tags });
      }),
    );
  };

  retryTags = () =>
    this.state.saveTagsError ? this.saveTags() : this.loadTags();

  openTags = () => {
    if (this.page?.pending) return;
    if (this.page) this.page.saved.saveTagsError = null;
    this.setState({
      view: "tags",
      saveTagsError: null,
      search: "",
      selectedTagIds: this.state.savedTagIds,
    });
    void this.loadTags();
  };
  openFailedSaves = () => this.setState({ view: "failed", retryError: null });
  retryQueuedSave = async (id: string) => {
    this.setState({ retryError: null });
    try {
      await this.deps.bridge.onRetryQueuedSave(id);
    } catch (error) {
      this.setState({
        retryError: this.report(error, "mobile-saved-page:retry"),
      });
    }
  };
  setNote = (note: string) => {
    if (this.page) this.page.saved.saveNoteError = null;
    this.setState({ note, saveNoteError: null });
  };
  setSearch = (search: string) => this.setState({ search });
  toggleTag = (id: string) => {
    if (this.state.saveTagsState === "running" || !this.state.contentId) return;
    if (this.page) this.page.saved.saveTagsError = null;
    this.setState({
      saveTagsError: null,
      selectedTagIds: this.state.selectedTagIds.includes(id)
        ? this.state.selectedTagIds.filter((tagId) => tagId !== id)
        : [...this.state.selectedTagIds, id],
    });
  };
  hasNoteChanges(state: Readonly<State>) {
    return (
      state.note !== state.savedNote &&
      (state.annotation != null || state.note.trim().length > 0)
    );
  }
  filteredTags(state: Readonly<State>) {
    const search = state.search.trim().toLocaleLowerCase();
    return state.tags.filter((tag) =>
      tag.name.toLocaleLowerCase().includes(search),
    );
  }

  // Never queue a write in the WebView. Native must receive it while the
  // initiating account and presentation still own the bridge.
  private submit(
    name: "saveNote" | "saveTags",
    work: Effect.Effect<void, unknown>,
  ) {
    const { page, signal } = this;
    if (!page || page.pending) return Promise.resolve();
    return this.executeTask(name, () => {
      page.pending = name;
      page.saved[`${name}Error`] = null;
      return work.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            page.pending = undefined;
            if (signal.aborted && this.page === page) {
              this.setState(
                name === "saveNote"
                  ? { saveNoteState: "pristine" }
                  : { saveTagsState: "pristine" },
              );
            }
          }),
        ),
        Effect.uninterruptible,
      );
    });
  }

  saveNote = async () => {
    const { contentId, note } = this.state;
    const { page } = this;
    if (!page || !contentId || !this.hasNoteChanges(this.state)) return;
    await this.submit(
      "saveNote",
      Effect.tryPromise({
        try: () =>
          this.deps.bridge.savePageNote({
            contentId,
            note,
            annotation: page.saved.annotation,
            annotationId: page.annotationId,
          }),
        catch: (error) => {
          const message = this.report(error, "mobile-saved-page:note-save");
          if (this.page === page && this.state.note === note) {
            page.saved.saveNoteError = message;
            this.setState({ saveNoteError: message });
          }
          return new Error(message, { cause: error });
        },
      }).pipe(
        Effect.map((annotation) => {
          page.saved.savedNote = note;
          page.saved.annotation = annotation;
          if (this.page === page) this.setState(page.saved);
        }),
      ),
    );
  };

  saveCurrentView = () =>
    this.state.view === "tags" ? this.saveTags() : this.saveNote();

  saveTags = async () => {
    const { contentId, selectedTagIds } = this.state;
    const { page, signal } = this;
    if (!page || !contentId) return;
    this.setState({ tagsError: null });
    await this.submit(
      "saveTags",
      Effect.tryPromise({
        try: () => {
          const { savedTagIds } = page.saved;
          return this.deps.bridge.savePageTags({
            contentId,
            addedTagIds: selectedTagIds.filter(
              (id) => !savedTagIds.includes(id),
            ),
            removedTagIds: savedTagIds.filter(
              (id) => !selectedTagIds.includes(id),
            ),
          });
        },
        catch: (error) => {
          const message = this.report(error, "mobile-saved-page:tags-save");
          if (
            this.page === page &&
            this.state.selectedTagIds === selectedTagIds
          ) {
            page.saved.saveTagsError = message;
            this.setState({ saveTagsError: message });
          }
          return new Error(message, { cause: error });
        },
      }).pipe(
        Effect.map(() => {
          page.saved.savedTagIds = selectedTagIds;
          if (this.page !== page) return;
          this.setState({
            savedTagIds: selectedTagIds,
            ...(!signal.aborted && { view: "saved" as const }),
          });
        }),
      ),
    );
  };

  /** Each press runs, also while an earlier one still waits for its answer. */
  private async leave(
    name: "back" | "annotate",
    open: () => Promise<void>,
  ): Promise<void> {
    if (this.state[`${name}State`] === "running") {
      this.setState(
        name === "back"
          ? { backState: "pristine" }
          : { annotateState: "pristine" },
      );
    }
    let failure: { error: unknown } | undefined;
    await this.executeTask(name, () =>
      this.leaveEffect(open).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() => {
            if (Cause.hasInterruptsOnly(cause)) return;
            failure = { error: Cause.squash(cause) };
            this.report(failure.error, `mobile-saved-page:${name}`);
          }),
        ),
      ),
    );
    if (failure) throw failure.error;
  }

  private leaveEffect(open: () => Promise<void>): Effect.Effect<void, unknown> {
    const { signal } = this;
    return Effect.gen({ self: this }, function* () {
      if (this.hasNoteChanges(this.state)) {
        const isDiscarded = yield* Effect.tryPromise({
          try: () => this.confirmDiscard(),
          catch: (error) => error,
        });
        if (!isDiscarded) return;
      }
      if (signal.aborted) return;
      yield* Effect.tryPromise({ try: open, catch: (error) => error });
    });
  }

  back = async () => {
    if (
      this.state.saveNoteState === "running" ||
      this.state.saveTagsState === "running"
    )
      return;
    if (this.state.view === "failed") {
      this.setState({ view: "saved" });
      return;
    }
    if (this.state.view === "tags") {
      this.setState({
        view: "saved",
        selectedTagIds: this.state.savedTagIds,
      });
      return;
    }
    await this.leave("back", () => this.deps.bridge.onBack());
  };
  annotate = async () => {
    if (
      this.state.saveNoteState === "running" ||
      this.state.saveTagsState === "running"
    )
      return;
    await this.leave("annotate", () => this.deps.bridge.onAnnotate());
  };
}
