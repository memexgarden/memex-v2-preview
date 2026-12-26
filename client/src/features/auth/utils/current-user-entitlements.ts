import { Effect } from "effect";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { AuthOperationContext } from "./operation-context";

type EntitlementsContext = Pick<
  AuthOperationContext,
  "currentUser" | "events" | "extensionBrowser" | "contentScriptRpcClient"
>;

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

interface AccountEntitlements {
  /** The account that the entitlements were read for. */
  userId: string;
  entitlements: UsageEntitlement | null;
}

/**
 * Stores the entitlements, then announces them here and in each tab while
 * their account is still the current one.
 */
export function setCurrentUserEntitlementsInMemory(
  context: EntitlementsContext,
  { userId, entitlements }: AccountEntitlements,
): Effect.Effect<void, unknown> {
  const { currentUser, events, extensionBrowser } = context;
  return Effect.gen(function* () {
    const { user } = currentUser;
    if (user?.id !== userId) {
      return;
    }
    const isCurrentAccount = () => currentUser.user?.id === userId;
    currentUser.setUser({
      ...user,
      entitlements: entitlements ?? undefined,
    });
    yield* call(() => currentUser.persist());
    if (!isCurrentAccount()) return;
    yield* call(() =>
      events.emit({
        type: "authStateChanged",
        user: currentUser.user,
        hasAuthSession: true,
      }),
    );
    const tabs = yield* call(() =>
      extensionBrowser.queryTabs().catch(() => []),
    );
    if (!isCurrentAccount()) return;
    yield* Effect.forEach(
      tabs.flatMap((tab) => (tab.id == null ? [] : [tab.id])),
      (tabId) => sendToTab(context, tabId, { userId, entitlements }),
      { concurrency: "unbounded", discard: true },
    );
  });
}

/** A tab without a content script does not answer, which is no failure. */
function sendToTab(
  {
    contentScriptRpcClient,
  }: Pick<EntitlementsContext, "contentScriptRpcClient">,
  tabId: number,
  { userId, entitlements }: AccountEntitlements,
): Effect.Effect<void> {
  return call(async () => {
    await contentScriptRpcClient({ tabId }).auth.setCurrentUserEntitlements(
      userId,
      entitlements,
    );
  }).pipe(Effect.ignore);
}
