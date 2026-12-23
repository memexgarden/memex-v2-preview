import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import type { PageInteractionsEvent } from "./types";
import type { PageInteractionsBackgroundDeps } from "../utils/operation-context";
import { requireCurrentUserId } from "../utils/require-current-user-id";

/**
 * The content-change subscriptions of the page-interactions Background Logic,
 * with the tab that owns each one. The shared realtime service stays on while
 * at least one subscription exists.
 */
export class ContentChangesSubscriptionsPlugin extends LogicPlugin<
  PageInteractionsBackgroundDeps,
  Record<string, never>
> {
  private owner?: AbortSignal;
  private readonly contentChangesSubscriptions = new Map<
    string,
    number | null
  >();
  private readonly pendingContentChangesSubscriptions = new Map<
    string,
    { tabId: number | null; request: LatestRequest }
  >();

  constructor(deps: PageInteractionsBackgroundDeps) {
    super({ deps, initialState: {} });
  }

  /** Drops every subscription and stops the realtime service. */
  clear = (): void => {
    this.owner?.removeEventListener("abort", this.clear);
    this.owner = undefined;
    for (const pending of this.pendingContentChangesSubscriptions.values()) {
      pending.request.cancel();
    }
    this.pendingContentChangesSubscriptions.clear();
    if (this.contentChangesSubscriptions.size === 0) return;
    this.contentChangesSubscriptions.clear();
    this.deps.services.contentChangesRealtime.stop();
  };

  protected async onInitialize(): Promise<void> {
    this.registerCleanup(this.clear);
  }

  removeForTab(tabId: number): void {
    for (const [subscriptionId, pending] of this
      .pendingContentChangesSubscriptions) {
      if (pending.tabId === tabId) {
        pending.request.cancel();
        this.pendingContentChangesSubscriptions.delete(subscriptionId);
      }
    }

    let removed = false;
    for (const [subscriptionId, subscriptionTabId] of this
      .contentChangesSubscriptions) {
      if (subscriptionTabId === tabId) {
        this.contentChangesSubscriptions.delete(subscriptionId);
        removed = true;
      }
    }

    if (removed && this.contentChangesSubscriptions.size === 0) {
      this.deps.services.contentChangesRealtime.stop();
    }
  }

  async addSubscription(params: {
    subscriptionId: string;
    tabId: number | null;
    signal: AbortSignal;
    rpcSignal: AbortSignal | undefined;
    events: { emitDetached(event: PageInteractionsEvent): void };
  }): Promise<void> {
    const { tabId, signal, rpcSignal, events } = params;
    if (this.signal.aborted || signal.aborted || rpcSignal?.aborted) {
      return;
    }

    if (this.owner !== signal) {
      this.clear();
      this.owner = signal;
      signal.addEventListener("abort", this.clear, { once: true });
    }
    const { subscriptionId } = params;
    this.pendingContentChangesSubscriptions
      .get(subscriptionId)
      ?.request.cancel();
    const request = new LatestRequest(signal);
    const read = request.start();
    this.pendingContentChangesSubscriptions.set(subscriptionId, {
      tabId,
      request,
    });
    rpcSignal?.addEventListener("abort", () => request.cancel(), {
      once: true,
      signal: read,
    });
    let userId: string | undefined;
    const outcome = await runTask({
      deps: this.deps,
      name: "subscribeToContentChanges",
      signal: read,
      task: () =>
        Effect.tryPromise({
          try: () => requireCurrentUserId(this.deps),
          catch: (error) => error,
        }).pipe(
          Effect.map((id) => {
            userId = id;
          }),
        ),
    });
    if (
      this.pendingContentChangesSubscriptions.get(subscriptionId)?.request !==
      request
    )
      return;
    this.pendingContentChangesSubscriptions.delete(subscriptionId);
    const cancelled = read.aborted;
    request.cancel();
    if (cancelled || outcome.kind === "interrupted") return;
    if (outcome.kind === "error") throw outcome.error;
    if (outcome.kind === "defect") throw new Error(outcome.message);
    if (!userId) throw new Error("User ID is required");

    this.contentChangesSubscriptions.set(subscriptionId, tabId);
    this.deps.services.contentChangesRealtime.start({
      userId,
      runSubscriptionTask: (work, onFailure) => {
        const task = new LatestRequest(signal);
        const taskSignal = task.start();
        void runTask({
          name: "contentChangesSubscription",
          signal: taskSignal,
          deps: this.deps,
          task: () => work,
        }).then((result) => {
          if (taskSignal.aborted) return;
          task.cancel();
          if (result.kind === "error") onFailure(result.error);
          if (result.kind === "defect") onFailure(new Error(result.message));
        });
        return () => task.cancel();
      },
      onLeave: (work, onFailure) => {
        // Channel removal must finish even after the plugin signal aborts.
        void runTask({
          name: "leaveContentChanges",
          signal: new AbortController().signal,
          deps: this.deps,
          task: () => work,
        }).then((result) => {
          if (result.kind === "error") onFailure(result.error);
          if (result.kind === "defect") onFailure(new Error(result.message));
        });
      },
      onUpdate: (update) => {
        if (signal.aborted) return;
        events.emitDetached(
          update.type === "changed"
            ? {
                type: "contentEntitiesChanged",
                entityIds: update.entityIds,
              }
            : { type: "contentEntitiesResyncRequired" },
        );
      },
    });
  }

  removeSubscription(subscriptionId: string): void {
    this.pendingContentChangesSubscriptions
      .get(subscriptionId)
      ?.request.cancel();
    this.pendingContentChangesSubscriptions.delete(subscriptionId);
    const removed = this.contentChangesSubscriptions.delete(subscriptionId);
    if (removed && this.contentChangesSubscriptions.size === 0) {
      this.deps.services.contentChangesRealtime.stop();
    }
  }
}
