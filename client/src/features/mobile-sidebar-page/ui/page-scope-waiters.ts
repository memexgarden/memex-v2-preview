import type {
  MobileSidebarPageScope,
  ResolvedMobileSidebarPageScope,
} from "../page-bridge/page-scope";
import { PAGE_SCOPE_WAIT_MS } from "./logic-constants";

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
): Promise<ResolvedMobileSidebarPageScope> {
  return new Promise((resolve, reject) => {
    const waiter: PageScopeWaiter = {
      scope,
      settle: () => {
        clearTimeout(timeout);
        resolve(scope as ResolvedMobileSidebarPageScope);
      },
      cancel: () => {
        clearTimeout(timeout);
        reject(new Error("The page changed"));
      },
    };
    const timeout = setTimeout(() => {
      waiters.splice(waiters.indexOf(waiter), 1);
      reject(new Error("The page is not ready for Memex yet"));
    }, PAGE_SCOPE_WAIT_MS);
    waiters.push(waiter);
  });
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
