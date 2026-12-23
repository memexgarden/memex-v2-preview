import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { AuthOperationContext } from "./operation-context";

type EntitlementsContext = Pick<
  AuthOperationContext,
  "currentUser" | "events" | "extensionBrowser" | "contentScriptRpcClient"
>;

/** Stores the entitlements, then announces them here and in each tab. */
export async function setCurrentUserEntitlementsInMemory(
  context: EntitlementsContext,
  entitlements: UsageEntitlement | null,
): Promise<void> {
  const { currentUser, events } = context;
  if (!currentUser.user) {
    return;
  }
  currentUser.setUser({
    ...currentUser.user,
    entitlements: entitlements ?? undefined,
  });
  await currentUser.persist();
  await events.emit({
    type: "authStateChanged",
    user: currentUser.user,
    hasAuthSession: true,
  });
  await broadcastToContentScripts(context, entitlements);
}

async function broadcastToContentScripts(
  context: Pick<
    EntitlementsContext,
    "extensionBrowser" | "contentScriptRpcClient"
  >,
  entitlements: UsageEntitlement | null,
): Promise<void> {
  const tabs = await context.extensionBrowser.queryTabs().catch(() => []);
  await Promise.allSettled(
    tabs.flatMap((tab) => {
      if (tab.id == null) {
        return [];
      }
      return (async () => {
        await context
          .contentScriptRpcClient({
            tabId: tab.id,
          })
          .auth.setCurrentUserEntitlements(entitlements);
      })();
    }),
  );
}
