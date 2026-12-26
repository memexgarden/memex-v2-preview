import { ConfirmationDialogPlugin } from "@/features/core/ui/components/confirmation-dialog";
import { Effect, Result } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { ClosedViewUpdates } from "@/features/core/utils/closed-view-updates";
import { submittedWrite } from "@/features/core/utils/submitted-write";
import { cacheRead } from "@/features/core/utils/cache-read";
import { Logic } from "@app/common/features/core/logic/logic";
import type { ChatThreadEntity } from "@app/common/features/page-interactions/types";
import type {
  GetSharedResourceOutput,
  VisitedSharedLinkListItem,
} from "@app/common/features/sharing/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { dispatchOptimisticSharedNavigation } from "./optimistic-shared-navigation";
import { buildInvitePath } from "../types";

const SHARED_SEARCH_TAG_ROOT_ID = "shared-search-root";

interface SharedResourcePageLogicDependencies {
  search: OptionsContextType["bgModules"]["search"];
  globalLogic: OptionsContextType["globalLogic"];
  errorHandling: OptionsContextType["bgModules"]["errorHandling"];
  hasAuthSession: OptionsContextType["globalState"]["hasAuthSession"];
  currentUserId?: string;
  visitedSharedLinks: OptionsContextType["globalState"]["visitedSharedLinks"];
  sharedResourceId?: string;
  token?: string;
  initialOptimisticLink?: VisitedSharedLinkListItem | null;
}

export interface SharedResourcePageLogicState {
  visitedSharedLinks: VisitedSharedLinkListItem[];
  visitedSharedLinksLoadState: "running" | "success" | "error";
  visitedSharedLinksError: string | null;
  pendingVisitedSharedResourceId: string | null;
  deletingVisitedSharedResourceId: string | null;
  editingVisitedSharedResourceId: string | null;
  savingVisitedSharedResourceId: string | null;
  visitedLinkAliasDraft: string;
  resource: GetSharedResourceOutput | null;
  loadedToken?: string;
  loadState: "running" | "success" | "error";
  errorMessage: string | null;
  optimisticVisitedLink: VisitedSharedLinkListItem | null;
  sharedViewTokenRejected: boolean;
}

export const getSharedResourceErrorMessage = (
  errorMessage?: string | null,
): string => {
  const normalized = errorMessage?.toLowerCase() ?? "";

  if (
    normalized.includes("invalid shared resource token") ||
    normalized.includes("invalid shared search token") ||
    normalized.includes("shared resource not found") ||
    normalized.includes("shared search not found") ||
    normalized.includes("500 internal server error")
  ) {
    return "This shared link is invalid, expired, or has been revoked.";
  }

  return errorMessage ?? "This shared content could not be opened.";
};

export type SharedResourcePageLogicDeps = Pick<
  SharedResourcePageLogicDependencies,
  "globalLogic" | "errorHandling"
>;
export type SharedResourcePageLogicProps = Omit<
  SharedResourcePageLogicDependencies,
  keyof SharedResourcePageLogicDeps
>;

export class SharedResourcePageLogic extends Logic<
  SharedResourcePageLogicDeps & {
    initialInputs: SharedResourcePageLogicProps;
  },
  SharedResourcePageLogicState,
  never,
  { confirmation: ConfirmationDialogPlugin }
> {
  private ready = false;
  private readonly visitedLinkUpdates = new ClosedViewUpdates({
    isClosed: () => this.signal.aborted,
    getUserId: () => this.deps.globalLogic.state.user?.id,
  });
  private readonly visitedLinksRequest = new LatestRequest(() => this.signal);
  private readonly resourceRequest = new LatestRequest(() => this.signal);

  constructor(
    deps: SharedResourcePageLogicDeps & {
      initialInputs: SharedResourcePageLogicProps;
    },
  ) {
    const props = deps.initialInputs;
    super({
      deps,
      initialState: {
        visitedSharedLinks: props.visitedSharedLinks,
        visitedSharedLinksLoadState: "success",
        visitedSharedLinksError: null,
        pendingVisitedSharedResourceId: null,
        deletingVisitedSharedResourceId: null,
        editingVisitedSharedResourceId: null,
        savingVisitedSharedResourceId: null,
        visitedLinkAliasDraft: "",
        resource: null,
        loadedToken: undefined,
        loadState: "running",
        errorMessage: null,
        optimisticVisitedLink:
          props.initialOptimisticLink ?? getOptimisticVisitedLinkFromHistory(),
        sharedViewTokenRejected: false,
      },
      plugins: { confirmation: () => new ConfirmationDialogPlugin({}) },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.ready = true;
    this.visitedLinkUpdates.applyWaiting();
    this.applyPageInputs();
  }

  private applyPageInputs(
    previousDependencies?: Readonly<SharedResourcePageLogicProps>,
  ): void {
    if (previousDependencies == null) {
      this.loadVisitedSharedLinks();
      this.loadSharedResource();
      return;
    }

    const tokenChanged =
      previousDependencies.token !== this.currentInputs.token;
    const sharedResourceChanged =
      previousDependencies.sharedResourceId !==
      this.currentInputs.sharedResourceId;
    const optimisticLinkChanged =
      previousDependencies.initialOptimisticLink !==
      this.currentInputs.initialOptimisticLink;
    const searchChanged =
      previousDependencies.search !== this.currentInputs.search;
    const accountChanged =
      previousDependencies.hasAuthSession !==
        this.currentInputs.hasAuthSession ||
      // The first user ID belongs to the session that already loads.
      (previousDependencies.currentUserId != null &&
        previousDependencies.currentUserId !==
          this.currentInputs.currentUserId);
    const visitedLinksLengthChanged =
      previousDependencies.visitedSharedLinks.length !==
      this.currentInputs.visitedSharedLinks.length;

    if (tokenChanged) {
      this.setState({ sharedViewTokenRejected: false });
    }

    if (tokenChanged || sharedResourceChanged || optimisticLinkChanged) {
      this.setState({
        optimisticVisitedLink:
          this.currentInputs.initialOptimisticLink ??
          getOptimisticVisitedLinkFromHistory(),
      });
    }

    if (accountChanged) this.resetVisitedLinkChanges();

    if (searchChanged || accountChanged || visitedLinksLengthChanged) {
      this.loadVisitedSharedLinks();
    }

    if (
      searchChanged ||
      accountChanged ||
      sharedResourceChanged ||
      (tokenChanged && !this.currentInputs.token)
    ) {
      this.loadSharedResource();
    }
  }

  protected onInputsChange(previous: SharedResourcePageLogicProps): void {
    if (this.ready) this.applyPageInputs(previous);
  }

  /** A change of the earlier account does not reset these fields itself. */
  private resetVisitedLinkChanges(): void {
    this.setState({
      deletingVisitedSharedResourceId: null,
      editingVisitedSharedResourceId: null,
      savingVisitedSharedResourceId: null,
      visitedLinkAliasDraft: "",
    });
  }

  getSharedChatThreadEntity(
    state: Readonly<SharedResourcePageLogicState>,
  ): ChatThreadEntity | undefined {
    const resource = state.resource;
    if (
      resource?.resourceType !== "library_entry" ||
      resource.contentType !== "chatThread"
    ) {
      return undefined;
    }

    return resource.entities.find(
      (entity): entity is ChatThreadEntity => entity.type === "chatThread",
    );
  }

  canEditSharedChatThread(
    state: Readonly<SharedResourcePageLogicState>,
    currentUserId: string | undefined,
  ): boolean {
    const resource = state.resource;
    return (
      resource?.resourceType === "library_entry" &&
      resource.contentType === "chatThread" &&
      currentUserId === resource.ownerUserId
    );
  }

  rejectSharedViewToken = (): void => {
    this.setState({ sharedViewTokenRejected: true });
    this.loadSharedResource();
  };

  setVisitedLinkAliasDraft = (visitedLinkAliasDraft: string): void => {
    this.setState({ visitedLinkAliasDraft });
  };

  openVisitedSharedLink = (link: VisitedSharedLinkListItem): void => {
    if (typeof window === "undefined") {
      return;
    }

    const isActiveSharedLink =
      link.sharedResourceId === this.state.resource?.sharedResourceId;
    const nextUrl = isActiveSharedLink
      ? "/dashboard"
      : buildInvitePath(link.publicToken);

    dispatchOptimisticSharedNavigation({
      token: isActiveSharedLink ? undefined : link.publicToken,
      optimisticVisitedLink: isActiveSharedLink ? null : link,
    });

    window.history.pushState(
      {
        optimisticVisitedLink: isActiveSharedLink ? null : link,
      },
      "",
      nextUrl,
    );
    window.dispatchEvent(new PopStateEvent("popstate"));
  };

  deleteVisitedSharedLink = (link: VisitedSharedLinkListItem): Promise<void> =>
    runBoundaryEffect(this.removeVisitedLink(link));

  private removeVisitedLink(
    link: VisitedSharedLinkListItem,
  ): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const isSameAccount = this.trackAccount();
      const isConfirmed = yield* Effect.promise(() =>
        this.plugins.confirmation.request(
          "Do you want to remove this shared link from your visited list?",
        ),
      );
      if (!isConfirmed || !isSameAccount()) return;

      this.setState({ deletingVisitedSharedResourceId: link.sharedResourceId });
      yield* this.changeVisitedLinks({
        context: "shared-page:remove-visited-link-failed",
        message: "Could not remove the shared link from your visited list.",
        inlineFallback: "Failed to remove visited shared link",
        write: () =>
          this.currentInputs.search.deleteVisitedSharedSearchLink({
            sharedResourceId: link.sharedResourceId,
          }),
        change: (links) =>
          links.filter(
            (currentLink) =>
              currentLink.sharedResourceId !== link.sharedResourceId,
          ),
        onSaved: () => {
          if (
            this.state.pendingVisitedSharedResourceId === link.sharedResourceId
          ) {
            this.setState({ pendingVisitedSharedResourceId: null });
          }
        },
      });
      if (!isSameAccount()) return;
      this.visitedLinkUpdates.apply(() =>
        this.setState({ deletingVisitedSharedResourceId: null }),
      );
    });
  }

  /** The first user ID belongs to the session that already loads. */
  private trackAccount(): () => boolean {
    const { globalLogic } = this.deps;
    const userId = globalLogic.state.user?.id;
    return () => userId == null || globalLogic.state.user?.id === userId;
  }

  /**
   * Rule W: the write of the user finishes after the page closes, and the
   * global list then gets the change. The next account sees none of it.
   */
  private changeVisitedLinks(params: {
    context: string;
    message?: string;
    inlineFallback: string;
    write: () => Promise<unknown>;
    change: (links: VisitedSharedLinkListItem[]) => VisitedSharedLinkListItem[];
    onSaved: () => void;
  }): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const { errorHandling, globalLogic } = this.deps;
      const isSameAccount = this.trackAccount();
      this.setState({ visitedSharedLinksError: null });
      const updateCache = Effect.sync(() => {
        if (!isSameAccount()) return;
        // A list read started before the write can return the old row.
        this.visitedLinksRequest.cancel();
        globalLogic.setVisitedSharedLinks(
          params.change(globalLogic.state.visitedSharedLinks),
        );
      });
      const saved = yield* submittedWrite({
        deps: { bgModules: { errorHandling }, globalLogic },
        context: params.context,
        message: params.message,
        isShownInline: () => !this.signal.aborted,
        write: Effect.gen(function* () {
          yield* Effect.tryPromise({
            try: params.write,
            catch: (error) => error,
          });
          yield* updateCache;
        }),
      });
      if (!isSameAccount()) return;
      if (Result.isFailure(saved)) {
        this.setState({
          visitedSharedLinksError:
            saved.failure instanceof Error
              ? saved.failure.message
              : params.inlineFallback,
        });
        return;
      }
      this.setState({
        visitedSharedLinks: params.change(this.state.visitedSharedLinks),
        visitedSharedLinksLoadState:
          this.state.visitedSharedLinksLoadState === "running"
            ? "success"
            : this.state.visitedSharedLinksLoadState,
      });
      this.visitedLinkUpdates.apply(params.onSaved);
    });
  }

  startEditingVisitedSharedLinkAlias = (
    link: VisitedSharedLinkListItem,
  ): void => {
    this.setState({
      editingVisitedSharedResourceId: link.sharedResourceId,
      visitedLinkAliasDraft: link.alias ?? link.title ?? "",
    });
  };

  cancelEditingVisitedSharedLinkAlias = (): void => {
    this.setState({
      editingVisitedSharedResourceId: null,
      visitedLinkAliasDraft: "",
    });
  };

  handleVisitedLinkAliasKeyDown = (
    event: { key: string; stopPropagation(): void; preventDefault(): void },
    link: VisitedSharedLinkListItem,
  ): void => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      void this.saveVisitedSharedLinkAlias(link);
    } else if (event.key === "Escape") {
      event.preventDefault();
      this.cancelEditingVisitedSharedLinkAlias();
    }
  };

  saveVisitedSharedLinkAlias = (
    link: VisitedSharedLinkListItem,
  ): Promise<void> => runBoundaryEffect(this.renameVisitedLink(link));

  private renameVisitedLink(
    link: VisitedSharedLinkListItem,
  ): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const alias = this.state.visitedLinkAliasDraft;
      const isSameAccount = this.trackAccount();
      this.setState({ savingVisitedSharedResourceId: link.sharedResourceId });
      yield* this.changeVisitedLinks({
        context: "shared-page:rename-visited-link-failed",
        inlineFallback: "Failed to save visited shared link alias",
        write: () =>
          this.currentInputs.search.updateVisitedSharedSearchLinkAlias({
            sharedResourceId: link.sharedResourceId,
            alias,
          }),
        change: (links) =>
          links.map((currentLink) =>
            currentLink.sharedResourceId === link.sharedResourceId
              ? { ...currentLink, alias: alias.trim() || undefined }
              : currentLink,
          ),
        onSaved: () =>
          this.setState({
            editingVisitedSharedResourceId: null,
            visitedLinkAliasDraft: "",
          }),
      });
      if (!isSameAccount()) return;
      this.visitedLinkUpdates.apply(() =>
        this.setState({ savingVisitedSharedResourceId: null }),
      );
    });
  }

  private loadVisitedSharedLinks(): void {
    const request = this.visitedLinksRequest.start();

    if (this.currentInputs.hasAuthSession !== true) {
      this.deps.globalLogic.setVisitedSharedLinks([]);
      this.setState({
        visitedSharedLinks: [],
        visitedSharedLinksLoadState: "success",
        visitedSharedLinksError: null,
      });
      return;
    }

    this.setState({
      visitedSharedLinksLoadState:
        this.currentInputs.visitedSharedLinks.length === 0
          ? "running"
          : this.state.visitedSharedLinksLoadState,
      visitedSharedLinksError: null,
    });

    const { search } = this.currentInputs;
    void runTask({
      name: "visitedSharedLinks",
      deps: this.deps,
      signal: request,
      task: () =>
        cacheRead((signal) =>
          search.listVisitedSharedSearchLinks({}, { signal }),
        ).pipe(
          Effect.map(({ links }) => {
            if (request.aborted) return;
            this.deps.globalLogic.setVisitedSharedLinks(links);
            this.setState({
              visitedSharedLinks: links,
              visitedSharedLinksLoadState: "success",
            });
          }),
        ),
    }).then((outcome) => {
      if (request.aborted) return;
      if (outcome.kind !== "error" && outcome.kind !== "defect") return;
      this.setState({
        visitedSharedLinksLoadState: "error",
        visitedSharedLinksError:
          outcome.error instanceof Error
            ? outcome.error.message
            : "Failed to load shared links",
      });
    });
  }

  private loadSharedResource(): void {
    const request = this.resourceRequest.start();

    if (this.currentInputs.token && !this.state.sharedViewTokenRejected) {
      return;
    }

    this.setState({ loadState: "running", errorMessage: null });

    const { search, sharedResourceId, token } = this.currentInputs;
    void runTask({
      name: "sharedResource",
      deps: this.deps,
      signal: request,
      task: () =>
        cacheRead(() =>
          search.getSharedResource({ sharedResourceId, token }),
        ).pipe(
          Effect.map((resource) => {
            if (request.aborted) return;
            if (resource.resourceType === "search_scope") {
              this.deps.globalLogic.plugins.tags.setSharedResourceTags(
                resource.tagEntities,
                SHARED_SEARCH_TAG_ROOT_ID,
              );
            }
            this.setState({
              resource,
              loadedToken: token,
              optimisticVisitedLink: null,
              loadState: "success",
            });
          }),
        ),
    }).then((outcome) => {
      if (request.aborted) return;
      if (outcome.kind !== "error" && outcome.kind !== "defect") return;
      this.setState({
        loadState: "error",
        errorMessage:
          outcome.error instanceof Error
            ? outcome.error.message
            : "Failed to load shared content",
      });
    });
  }
}

function getOptimisticVisitedLinkFromHistory(): VisitedSharedLinkListItem | null {
  if (typeof window === "undefined") {
    return null;
  }

  const candidate = (
    window.history.state as { optimisticVisitedLink?: unknown }
  )?.optimisticVisitedLink;

  if (!candidate || typeof candidate !== "object") {
    return null;
  }

  const maybeLink = candidate as Partial<VisitedSharedLinkListItem>;
  if (
    typeof maybeLink.sharedResourceId !== "string" ||
    typeof maybeLink.publicToken !== "string" ||
    (maybeLink.resourceType !== "search_scope" &&
      maybeLink.resourceType !== "library_entry")
  ) {
    return null;
  }

  return maybeLink as VisitedSharedLinkListItem;
}
