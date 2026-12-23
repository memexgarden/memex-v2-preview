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
  private readonly contentChangesSubscriptions = new Map<
    string,
    number | null
  >();
  private readonly pendingContentChangesSubscriptions = new Map<
    string,
    { tabId: number | null; token: symbol }
  >();

  constructor(deps: PageInteractionsBackgroundDeps) {
    super({ deps, initialState: {} });
  }

  /** Drops every subscription and stops the realtime service. */
  clear(): void {
    this.pendingContentChangesSubscriptions.clear();
    this.contentChangesSubscriptions.clear();
    this.deps.services.contentChangesRealtime.stop();
  }

  removeForTab(tabId: number): void {
    for (const [subscriptionId, pending] of this
      .pendingContentChangesSubscriptions) {
      if (pending.tabId === tabId) {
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
    if (signal.aborted || rpcSignal?.aborted) {
      return;
    }

    const pendingToken = Symbol("contentChangesSubscription");
    this.pendingContentChangesSubscriptions.set(params.subscriptionId, {
      tabId,
      token: pendingToken,
    });

    let userId: string;
    try {
      userId = await requireCurrentUserId(this.deps);
    } catch (error) {
      if (
        this.pendingContentChangesSubscriptions.get(params.subscriptionId)
          ?.token === pendingToken
      ) {
        this.pendingContentChangesSubscriptions.delete(params.subscriptionId);
      }
      throw error;
    }

    const currentPending = this.pendingContentChangesSubscriptions.get(
      params.subscriptionId,
    );
    if (currentPending?.token !== pendingToken) {
      return;
    }
    this.pendingContentChangesSubscriptions.delete(params.subscriptionId);

    if (signal.aborted || rpcSignal?.aborted) {
      return;
    }

    this.contentChangesSubscriptions.set(params.subscriptionId, tabId);
    this.deps.services.contentChangesRealtime.start({
      userId,
      onUpdate: (update) => {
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
    this.pendingContentChangesSubscriptions.delete(subscriptionId);
    this.contentChangesSubscriptions.delete(subscriptionId);
    if (this.contentChangesSubscriptions.size === 0) {
      this.deps.services.contentChangesRealtime.stop();
    }
  }
}
