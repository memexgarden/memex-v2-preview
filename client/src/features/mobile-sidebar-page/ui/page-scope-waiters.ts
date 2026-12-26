import { Effect } from "effect";
import { PAGE_SCOPE_WAIT_MS } from "./logic-constants";
import type {
  MobileSidebarPageScope,
  ResolvedMobileSidebarPageScope,
} from "../types";

/** A call that waits for its document's scope to resolve. */
export interface PageScopeWaiter {
  scope: MobileSidebarPageScope;
  settle(): void;
  cancel(): void;
}

/** Waits a bounded time in `waiters` until the scope resolves. */
export function waitForPageScope(
  waiters: PageScopeWaiter[],
  scope: MobileSidebarPageScope,
): Effect.Effect<ResolvedMobileSidebarPageScope, Error> {
  return Effect.callback<ResolvedMobileSidebarPageScope, Error>((resume) => {
    const waiter: PageScopeWaiter = {
      scope,
      settle: () =>
        resume(Effect.succeed(scope as ResolvedMobileSidebarPageScope)),
      cancel: () => resume(Effect.fail(new Error("The page changed"))),
    };
    waiters.push(waiter);
    return Effect.sync(() => {
      const index = waiters.indexOf(waiter);
      if (index >= 0) waiters.splice(index, 1);
    });
  }).pipe(
    Effect.timeoutOrElse({
      duration: PAGE_SCOPE_WAIT_MS,
      orElse: () =>
        Effect.fail(new Error("The page is not ready for Memex yet")),
    }),
  );
}

/** Answers the calls that wait for this scope; it has its page id now. */
export function settlePageScopeWaiters(
  waiters: PageScopeWaiter[],
  scope: MobileSidebarPageScope,
): void {
  const settled = waiters.filter((waiter) => waiter.scope === scope);
  const others = waiters.filter((waiter) => waiter.scope !== scope);
  waiters.splice(0, waiters.length, ...others);
  for (const waiter of settled) {
    waiter.settle();
  }
}

export function cancelPageScopeWaiters(waiters: PageScopeWaiter[]): void {
  for (const waiter of waiters.splice(0)) {
    waiter.cancel();
  }
}
