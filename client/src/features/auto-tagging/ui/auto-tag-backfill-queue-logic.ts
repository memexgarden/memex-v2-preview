import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { AutoTaggingBackfillQueueItem } from "@app/common/features/auto-tagging/types";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { trackAccount } from "@/features/core/utils/track-account";
import { withRpcSignal } from "@/features/web-extension-rpc/utils/with-rpc-signal";

const QUEUE_PAGE_SIZE = 50;
const QUEUE_REFRESH_INTERVAL_MS = 10_000;

export interface AutoTagBackfillQueueLogicDependencies {
  browserWindow: Window;
  bgModules: ExtUIContextType["bgModules"];
}

export interface AutoTagBackfillQueueLogicProps {
  context: ExtUIContextType;
  isOpen: boolean;
}

export interface AutoTagBackfillQueueLogicState {
  items: AutoTaggingBackfillQueueItem[];
  loadState: "idle" | "loading" | "ready" | "error";
  pageIndex: number;
  hasNextPage: boolean;
  helpState: TaskState;
  helpError: string | null;
  errorMessage: string | null;
}

export class AutoTagBackfillQueueLogic extends Logic<
  AutoTagBackfillQueueLogicDependencies & {
    initialInputs: AutoTagBackfillQueueLogicProps;
  },
  AutoTagBackfillQueueLogicState
> {
  private loadRequest = new LatestRequest(this.signal);
  private pendingPageIndex: number | null = null;
  private refreshIntervalId: number | null = null;

  constructor(
    deps: AutoTagBackfillQueueLogicDependencies & {
      initialInputs: AutoTagBackfillQueueLogicProps;
    },
  ) {
    super({
      deps,
      initialState: {
        items: [],
        loadState: "idle",
        pageIndex: 0,
        hasNextPage: false,
        helpState: "pristine",
        helpError: null,
        errorMessage: null,
      },
    });
  }

  protected onInputsChange(
    previous: Readonly<AutoTagBackfillQueueLogicProps>,
  ): void {
    if (previous.isOpen !== this.currentInputs.isOpen) {
      void this.applyOpenState();
    }
  }

  protected async onInitialize(): Promise<void> {
    this.loadRequest = new LatestRequest(this.signal);
    this.pendingPageIndex = null;
    this.signal.addEventListener(
      "abort",
      () => {
        this.clearRefreshInterval();
        this.loadRequest.cancel();
        this.pendingPageIndex = null;
      },
      {
        once: true,
      },
    );
    await this.applyOpenState();
  }

  private applyOpenState(): Promise<void> {
    this.clearRefreshInterval();
    if (!this.currentInputs.isOpen || this.signal.aborted) {
      this.loadRequest.cancel();
      this.pendingPageIndex = null;
      return Promise.resolve();
    }

    this.setState({ pageIndex: 0 });
    const loading = this.loadQueue();
    this.refreshIntervalId = this.deps.browserWindow.setInterval(() => {
      if (this.pendingPageIndex === this.state.pageIndex) return;
      void this.loadQueue();
    }, QUEUE_REFRESH_INTERVAL_MS);
    return loading;
  }

  protected async onCleanup(): Promise<void> {
    this.clearRefreshInterval();
    this.loadRequest.cancel();
    this.pendingPageIndex = null;
  }

  loadQueue = async (): Promise<void> => {
    if (!this.currentInputs.isOpen) {
      return;
    }
    const signal = this.loadRequest.start();
    if (signal.aborted) {
      return;
    }
    const isSameAccount = trackAccount(
      () => this.currentInputs.context.globalLogic.state,
    );
    const pageIndex = this.state.pageIndex;
    this.pendingPageIndex = pageIndex;
    if (this.state.loadState === "idle") {
      this.setState({ loadState: "loading" });
    }

    const outcome = await runTask({
      name: "loadAutoTaggingBackfillQueue",
      signal,
      deps: this.deps,
      task: () =>
        Effect.gen({ self: this }, function* () {
          const page = yield* Effect.tryPromise({
            try: (readSignal) =>
              withRpcSignal(
                this.currentInputs.context.bgModules.pageInteractions,
                readSignal,
              )
                .listAutoTaggingBackfillQueue({
                  limit: QUEUE_PAGE_SIZE,
                  offset: pageIndex * QUEUE_PAGE_SIZE,
                  includeCompleted: true,
                })
                .then(({ items, hasNextPage }) => ({ items, hasNextPage })),
            catch: (error) => error,
          });
          if (signal.aborted || !this.currentInputs.isOpen || !isSameAccount())
            return;
          this.setState({
            ...page,
            loadState: "ready",
            errorMessage: null,
          });
        }),
    });

    if (!signal.aborted) {
      this.pendingPageIndex = null;
      if (!isSameAccount()) return this.loadQueue();
    }

    if (
      signal.aborted ||
      !this.currentInputs.isOpen ||
      outcome.kind === "interrupted" ||
      outcome.kind === "success"
    ) {
      return;
    }

    const error =
      outcome.kind === "error" ? outcome.error : new Error(outcome.message);
    this.reportFailure("Could not load auto-tagging queue", error);
    this.setState({
      loadState: "error",
      errorMessage:
        error instanceof Error
          ? error.message
          : "Could not load auto-tagging queue",
    });
  };

  previousPage = (): void => {
    if (this.state.loadState === "loading") return;
    this.setState({
      pageIndex: Math.max(0, this.state.pageIndex - 1),
      loadState: "loading",
    });
    void this.loadQueue();
  };

  nextPage = (): void => {
    if (!this.state.hasNextPage || this.state.loadState === "loading") return;
    this.setState({
      pageIndex: this.state.pageIndex + 1,
      loadState: "loading",
    });
    void this.loadQueue();
  };

  handleHelpClick = (event: { currentTarget: Element }): void => {
    const anchor = event.currentTarget;
    void this.executeTask("help", () =>
      // A failure answers the user's click, so it is reported also after the queue closes.
      Effect.uninterruptible(
        Effect.tryPromise({
          try: () =>
            this.currentInputs.context.uiCapabilities.supportChat.openSupportChat(
              {
                getCurrentUser: () => this.deps.bgModules.auth.getCurrentUser(),
                anchor,
              },
            ),
          catch: (error) => error,
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              this.reportFailure(
                "Failed to open auto-tagging queue support chat",
                error,
              );
            }),
          ),
        ),
      ),
    );
  };

  private reportFailure(context: string, error: unknown): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });
  }

  private clearRefreshInterval(): void {
    if (this.refreshIntervalId == null) return;
    this.deps.browserWindow.clearInterval(this.refreshIntervalId);
    this.refreshIntervalId = null;
  }
}
