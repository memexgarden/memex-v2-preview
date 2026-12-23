import type { RpcCallOptions } from "@/features/web-extension-rpc/types";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { cacheRead } from "@/features/core/utils/cache-read";
import { isAccountChangedError } from "@/features/core/utils/require-current-account";
import { Effect } from "effect";
export type { ViewsCreateDraft } from "../types";
import type { TaskName } from "@app/common/features/core/logic/logic";
import { TaskQueue } from "@/features/core/utils/tasks";
import { Logic } from "@app/common/features/core/logic/logic";
import { ConfirmationDialogPlugin } from "@/features/core/ui/components/confirmation-dialog";
import type {
  ListViewsInput,
  ListViewsOutput,
  ViewListItem,
  ViewSharingLinkListItem,
} from "@app/common/features/views/types";
import type { SharedSearchScopeDefinition } from "@app/common/features/sharing/types";
import { copyTextToClipboard } from "@/features/core/utils/clipboard";
import { buildSharedViewPath } from "@app/common/features/core/utils/content/shared-link-url";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import type { RuleExpression } from "@/features/core/ui/components/rules-designer/expression";
import type { ViewsCreateDraft } from "../types";
import {
  getInitialViewsRouteState,
  type ViewsRouteDependencies,
  type ViewsRouteInputs,
  type ViewsRouteState,
} from "../utils/views-route-state";
import {
  getAiFilterHydrationError,
  viewScopeToSharedDefinition,
} from "../utils/view-scope";
import {
  buildViewInviteUrl,
  getListViewPublicProfiles,
  normalizeErrorMessage,
} from "../utils/views-route-format";
import {
  rulesFromCreateDraft,
  viewExpressionToRules,
} from "./view-rules-draft";
import type { ViewsRouteOperationCore } from "./views-route-operation-core";
import {
  createViewShareLink,
  createViewShareLinkWithDisplayNameGate,
} from "./views-route-share-link";
import {
  deleteViewsRouteView,
  saveViewsRouteEditor,
} from "./views-route-view-saves";

export class ViewsRouteLogic extends Logic<
  ViewsRouteDependencies & { initialInputs?: ViewsRouteInputs },
  ViewsRouteState,
  never,
  { confirmation: ConfirmationDialogPlugin }
> {
  private readonly viewsRequest = new LatestRequest(() => this.signal);
  private readonly mutationQueue = new TaskQueue();
  private readonly copyQueue = new TaskQueue();
  private shareModalGeneration = 0;

  private runQueuedMutation(
    name: TaskName<ViewsRouteState>,
    task: () => Promise<void>,
  ): Promise<void> {
    const signal = this.signal;
    return this.mutationQueue.run(() =>
      signal.aborted
        ? task().catch(() => undefined)
        : this.executeTask(name, () =>
            Effect.uninterruptible(
              Effect.tryPromise({ try: () => task(), catch: (error) => error }),
            ),
          ),
    );
  }
  private copiedSharedViewLinkResetTimeout: ReturnType<
    typeof setTimeout
  > | null = null;
  /** What the operation functions in `ui/` read and write through. */
  private readonly operations: ViewsRouteOperationCore = {
    deps: this.deps,
    getSignal: () => this.signal,
    getState: () => this.state,
    setState: (updates) => this.setState(updates),
    executeTask: (name, task) => this.executeTask(name, task),
    runQueuedMutation: (name, task) => this.runQueuedMutation(name, task),
    confirm: (message) => this.plugins.confirmation.request(message),
    loadViews: (options) => this.loadViews(options),
    discardCreateModal: () => this.discardCreateModal(),
    handleOpenViewActionRequest: () => this.handleOpenViewActionRequest(),
    getShareModalGeneration: () => this.shareModalGeneration,
    getSharingView: () => this.getSharingView(),
    markSharedViewLinkCopied: (linkId) => this.markSharedViewLinkCopied(linkId),
  };

  constructor(
    deps: ViewsRouteDependencies & { initialInputs?: ViewsRouteInputs },
  ) {
    super({
      deps,
      initialState: getInitialViewsRouteState(),
      plugins: {
        confirmation: () => new ConfirmationDialogPlugin({}),
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.handleOpenRequest();
    await this.loadViews();
  }

  protected onInputsChange(previous: ViewsRouteInputs | undefined): void {
    if (
      previous?.openRequest !== this.currentInputs?.openRequest ||
      previous?.onOpenRequestHandled !==
        this.currentInputs?.onOpenRequestHandled
    ) {
      this.handleOpenRequest();
    }
  }

  /**
   * Runs the parent's open request: a create draft opens the create modal,
   * and a view action opens the share or edit modal once that view is
   * loaded. A handled request goes back to the parent.
   */
  private handleOpenRequest(): void {
    const openRequest = this.currentInputs?.openRequest;
    if (openRequest?.createDraft != null) {
      this.openCreateModal(openRequest.createDraft);
      this.currentInputs?.onOpenRequestHandled?.(openRequest);
    }
    this.handleOpenViewActionRequest(openRequest);
  }

  private handleOpenViewActionRequest(
    openRequest = this.currentInputs?.openRequest,
  ): void {
    const viewAction = openRequest?.viewAction;
    if (openRequest == null || viewAction == null) {
      return;
    }
    const view = this.state.views.find(
      (candidate) => candidate.id === viewAction.viewId,
    );
    if (view == null) {
      return;
    }

    if (viewAction.type === "share") {
      this.openShareModal(view);
    } else {
      this.openEditModal(view);
    }
    this.currentInputs?.onOpenRequestHandled?.(openRequest);
  }

  protected async onCleanup(): Promise<void> {
    this.clearCopiedSharedViewLinkResetTimeout();
  }

  loadViews = async (options: { force?: boolean } = {}): Promise<void> => {
    const signal = this.signal;
    const request = this.viewsRequest.start();
    if (signal.aborted) return;
    if (!options.force && this.loadViewsFromGlobalCache()) return;

    const userId = this.deps.globalReader.state.user?.id;
    this.setState({ loadState: "running", loadError: null });
    const outcome = await runTask({
      name: "load",
      deps: this.deps,
      signal: request,
      task: () =>
        Effect.gen({ self: this }, function* () {
          const search: {
            listViews(
              input: ListViewsInput,
              options: RpcCallOptions,
            ): Promise<ListViewsOutput>;
          } = this.deps.bgModules.search;
          const output = yield* cacheRead<ListViewsOutput>((readSignal) =>
            typeof this.deps.viewsReader?.loadViewsIntoCache === "function"
              ? this.deps.viewsReader.loadViewsIntoCache({
                  force: options.force ?? false,
                })
              : search.listViews({}, { signal: readSignal }),
          );
          if (
            signal.aborted ||
            request.aborted ||
            userId !== this.deps.globalReader.state.user?.id
          )
            return;
          this.deps.globalReader.cachePublicUserProfiles(
            getListViewPublicProfiles(output),
          );
          this.setState({ views: output.views, loadState: "success" });
          this.handleOpenViewActionRequest();
        }),
    });
    if (signal.aborted || request.aborted) return;
    const failure =
      outcome.kind === "error" || outcome.kind === "defect" ? outcome : null;
    if (
      userId !== this.deps.globalReader.state.user?.id ||
      isAccountChangedError(failure?.error)
    ) {
      return this.loadViews({ force: true });
    }
    if (failure) {
      this.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error: failure.error,
        options: { context: "Views load failed", errorClass: "red" },
      });
      this.setState({
        loadState: "error",
        loadError: normalizeErrorMessage(failure.error),
      });
    }
  };

  private loadViewsFromGlobalCache(): boolean {
    const cachedViews = this.deps.viewsReader.state;
    if (cachedViews?.loadState !== "success") {
      return false;
    }

    this.setState({
      loadState: "success",
      loadError: null,
      views: cachedViews.views,
    });
    this.handleOpenViewActionRequest();
    return true;
  }

  openCreateModal = (draft?: ViewsCreateDraft) => {
    const rulesExpression = rulesFromCreateDraft(draft);
    const createInitialSnapshot = this.getCreateSnapshot({
      titleDraft: draft?.titleDraft ?? "",
      descriptionDraft: draft?.descriptionDraft ?? "",
      faviconDraft: draft?.faviconDraft ?? "",
      rulesExpression,
    });
    this.setState({
      isCreateModalOpen: true,
      createState: "pristine",
      createError: null,
      createInitialSnapshot,
      titleDraft: draft?.titleDraft ?? "",
      descriptionDraft: draft?.descriptionDraft ?? "",
      faviconDraft: draft?.faviconDraft ?? "",
      rulesExpression,
      rulesTextError: null,
      editingViewId: null,
    });
  };

  openEditModal = (view: ViewListItem) => {
    const rulesExpression = viewExpressionToRules(
      view.scope.expression,
      view.aiFilters ?? [],
    );
    const createInitialSnapshot = this.getCreateSnapshot({
      titleDraft: view.title,
      descriptionDraft: view.description,
      faviconDraft: view.favicon ?? "",
      rulesExpression,
    });
    this.setState({
      isCreateModalOpen: true,
      createState: "pristine",
      createError: getAiFilterHydrationError(view),
      createInitialSnapshot,
      editingViewId: view.id,
      titleDraft: view.title,
      descriptionDraft: view.description,
      faviconDraft: view.favicon ?? "",
      rulesExpression,
      rulesTextError: null,
    });
  };

  private getCreateSnapshot(
    state: Pick<
      ViewsRouteState,
      "titleDraft" | "descriptionDraft" | "faviconDraft" | "rulesExpression"
    >,
  ): string {
    return JSON.stringify({
      titleDraft: state.titleDraft,
      descriptionDraft: state.descriptionDraft,
      faviconDraft: state.faviconDraft,
      rulesExpression: state.rulesExpression,
    });
  }

  isCreateModalDirty = (state = this.state): boolean => {
    if (!state.isCreateModalOpen || state.createInitialSnapshot == null) {
      return false;
    }

    return this.getCreateSnapshot(state) !== state.createInitialSnapshot;
  };

  requestCloseCreateModal = (): boolean => {
    if (this.state.createState === "running") {
      return false;
    }
    if (this.isCreateModalDirty()) {
      void this.confirmDiscardCreateModal();
      return false;
    }

    return true;
  };

  closeCreateModal = () => {
    if (!this.requestCloseCreateModal()) {
      return;
    }

    this.discardCreateModal();
  };

  discardCreateModal = () => {
    if (this.state.createState === "running") {
      return;
    }
    this.setState({
      isCreateModalOpen: false,
      createError: null,
      createInitialSnapshot: null,
      editingViewId: null,
      faviconPickerTarget: null,
    });
  };

  /** Asks over the editor whether to drop its unsaved edits. */
  private confirmDiscardCreateModal = async (): Promise<void> => {
    const discard = await this.plugins.confirmation.request({
      title: "Discard unsaved edits?",
      description: "Your changes to this view will be lost.",
      confirmLabel: "Discard",
    });
    if (discard) this.discardCreateModal();
  };

  setTitleDraft = (titleDraft: string) => this.setState({ titleDraft });
  setDescriptionDraft = (descriptionDraft: string) =>
    this.setState({ descriptionDraft });
  setFaviconDraft = (faviconDraft: string) => this.setState({ faviconDraft });
  setRulesExpression = (rulesExpression: RuleExpression | null) =>
    this.setState({ rulesExpression, createError: null });
  setRulesTextError = (rulesTextError: string | null) =>
    this.setState({ rulesTextError });
  openFaviconPicker = (faviconPickerTarget: HTMLElement) => {
    this.setState({ faviconPickerTarget });
  };

  closeFaviconPicker = () => {
    this.setState({ faviconPickerTarget: null });
  };

  selectFavicon = (favicon: string) => {
    this.setState({ faviconDraft: favicon });
    this.closeFaviconPicker();
  };

  createView = () => saveViewsRouteEditor(this.operations);

  deleteView = (view: ViewListItem) =>
    deleteViewsRouteView(this.operations, view);

  deleteEditingView = async () => {
    const view = this.state.views.find(
      (candidate) => candidate.id === this.state.editingViewId,
    );
    if (view != null) {
      await this.deleteView(view);
    }
  };

  openShareModal = (view: ViewListItem) => {
    this.shareModalGeneration++;
    this.clearCopiedSharedViewLinkResetTimeout();
    this.setState({
      isShareModalOpen: true,
      sharingViewId: view.id,
      shareAccessMode: "public_link",
      shareUrl: undefined,
      shareCreationState:
        this.state.shareCreationState === "running" ? "running" : "pristine",
      shareCreationError: null,
      isSharingViewPublic: view.sharing?.accessMode === "public",
      sharePublicAccessState: "pristine",
      sharePublicAccessError: null,
      sharingIdentityError: null,
      deleteSharedViewLinkError: null,
      deletingSharedViewLinkId: null,
      copiedSharedViewLinkId: null,
    });
  };

  closeShareModal = () => {
    this.shareModalGeneration++;
    this.clearCopiedSharedViewLinkResetTimeout();
    this.setState({
      isShareModalOpen: false,
      sharingViewId: null,
      shareUrl: undefined,
      shareCreationState:
        this.state.shareCreationState === "running" ? "running" : "pristine",
      shareCreationError: null,
      isSharingViewPublic: false,
      sharePublicAccessState: "pristine",
      sharePublicAccessError: null,
      sharingIdentityError: null,
      deleteSharedViewLinkError: null,
      deletingSharedViewLinkId: null,
      copiedSharedViewLinkId: null,
      isShareDisplayNameGateOpen: false,
    });
  };

  setShareAccessMode = (shareAccessMode: ViewsRouteState["shareAccessMode"]) =>
    this.setState({ shareAccessMode });

  closeShareDisplayNameGate = () => {
    this.setState({ isShareDisplayNameGateOpen: false });
  };

  getSharingView = (state = this.state): ViewListItem | null =>
    state.views.find((view) => view.id === state.sharingViewId) ?? null;

  getSharingDefinition = (): SharedSearchScopeDefinition => {
    const view = this.getSharingView();
    return view
      ? viewScopeToSharedDefinition(view.scope)
      : { sortBy: "date-desc" };
  };

  buildPublicViewUrl = (token: string, view: ViewListItem | null): string =>
    buildViewInviteUrl(token, view);

  /** The link that opens the View without a key once keyless access is on. */
  getSharingViewKeylessUrl = (state = this.state): string | null =>
    state.sharingViewId
      ? getMemexUrl(buildSharedViewPath({ viewId: state.sharingViewId }))
      : null;

  /** Turns access without a key on or off; the switch moves at once. */
  setSharingViewPublic = async (isPublic: boolean) => {
    const view = this.getSharingView();
    if (!view || view.accessRole !== "owner") {
      return;
    }

    const signal = this.signal;
    const generation = this.shareModalGeneration;
    const wasPublic = this.state.isSharingViewPublic;
    this.setState({
      isSharingViewPublic: isPublic,
      sharePublicAccessError: null,
    });
    await this.runQueuedMutation("sharePublicAccess", async () => {
      try {
        await this.deps.bgModules.libraryResources.setViewPublic({
          viewId: view.id,
          isPublic,
        });
      } catch (error) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failure of the user's change of access without a key is reported also after the views page closes.
        this.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "View access without a key update failed",
            errorClass: "red",
          },
        });
        if (
          !signal.aborted &&
          generation === this.shareModalGeneration &&
          this.state.isSharingViewPublic === isPublic
        ) {
          this.setState({ isSharingViewPublic: wasPublic });
        }
        throw new Error(normalizeErrorMessage(error));
      }
      await this.loadViews({ force: true });
    });
  };

  getSharingLinks = (view = this.getSharingView()): ViewSharingLinkListItem[] =>
    view?.sharing?.links?.filter((link) => link.publicToken?.trim()) ?? [];

  private clearCopiedSharedViewLinkResetTimeout = () => {
    if (this.copiedSharedViewLinkResetTimeout == null) {
      return;
    }
    clearTimeout(this.copiedSharedViewLinkResetTimeout);
    this.copiedSharedViewLinkResetTimeout = null;
  };

  private markSharedViewLinkCopied = (copiedSharedViewLinkId: string) => {
    this.clearCopiedSharedViewLinkResetTimeout();
    this.setState({ copiedSharedViewLinkId });
    this.copiedSharedViewLinkResetTimeout = setTimeout(() => {
      this.setState({ copiedSharedViewLinkId: null });
      this.copiedSharedViewLinkResetTimeout = null;
    }, 3000);
  };

  createSharedViewLink = () => createViewShareLink(this.operations);

  createSharedViewLinkWithDisplayNameGate = () =>
    createViewShareLinkWithDisplayNameGate(this.operations);

  createSharedViewLinkAfterDisplayNameGate = async () => {
    this.setState({ isShareDisplayNameGateOpen: false });
    await this.createSharedViewLink();
  };

  copySharedViewLink = () => {
    if (!this.state.shareUrl) {
      return;
    }
    void this.copySharedLink(this.state.shareUrl, "created-link");
  };

  copyExistingSharedViewLink = (link: ViewSharingLinkListItem) => {
    if (!link.publicToken) {
      return;
    }
    void this.copySharedLink(
      this.buildPublicViewUrl(link.publicToken, this.getSharingView()),
      link.sharedResourceId,
    );
  };

  private copySharedLink = (url: string, linkId: string) => {
    const signal = this.signal;
    return this.copyQueue.run(async () => {
      const copy = async () => {
        await copyTextToClipboard(this.deps.services.clipboard, url);
        if (signal.aborted) return;
        this.markSharedViewLinkCopied(linkId);
      };
      if (signal.aborted) {
        await copy().catch(() => undefined);
        return;
      }
      await this.executeTask("copySharedLink", copy);
    });
  };

  deleteSharedViewLink = async (link: ViewSharingLinkListItem) => {
    const signal = this.signal;
    const generation = this.shareModalGeneration;
    if (
      !(await this.plugins.confirmation.request(
        "Remove this sharing link? Everyone using it will lose access to this View, but their contributions will stay.",
      ))
    ) {
      return;
    }

    this.setState({
      deletingSharedViewLinkId: link.sharedResourceId,
      shareCreationError: null,
      sharingIdentityError: null,
      deleteSharedViewLinkError: null,
    });
    await this.runQueuedMutation("deleteSharedViewLink", async () => {
      try {
        await this.deps.bgModules.search.deleteSharedViewLink({
          sharedResourceId: link.sharedResourceId,
        });
        await this.loadViews({ force: true });
      } catch (error) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: report a failed removal even after cleanup.
        this.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: { context: "View link deletion failed", errorClass: "red" },
        });
        if (!signal.aborted && generation === this.shareModalGeneration)
          this.setState({
            shareCreationError: normalizeErrorMessage(error),
          });
        throw new Error(normalizeErrorMessage(error));
      } finally {
        if (this.state.deletingSharedViewLinkId === link.sharedResourceId)
          this.setState({ deletingSharedViewLinkId: null });
      }
    });
  };
}
