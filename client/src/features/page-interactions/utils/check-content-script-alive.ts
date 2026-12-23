import type { PageInteractionsBackgroundDeps } from "./operation-context";

export async function checkContentScriptAlive(
  deps: PageInteractionsBackgroundDeps,
  tabId: number,
): Promise<boolean> {
  try {
    await deps.contentScriptRpcClient({ tabId }).lifecycle.checkLoaded();
    return true;
  } catch (e) {
    return false;
  }
}
