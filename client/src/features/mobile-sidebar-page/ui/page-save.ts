import type { MobilePageHelperContentScriptInterface } from "@/features/in-page-ui/page-helper/types";
import type { OptionsContextType } from "@/options-script/types";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/save-insufficient-credits-error";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ResolvedMobileSidebarPageScope } from "../page-bridge/page-scope";
import { buildSavePageEntity } from "./page-entity-helpers";

/**
 * Saves the page with the page helper's save request. The page's fields
 * are untrusted: its URL and ids come from the app's page context, and
 * the save needs credits like the in-page save did.
 */
export async function savePageWithHelper(deps: {
  globalLogic: Pick<
    OptionsContextType["globalLogic"],
    "state" | "isActionAllowed" | "saveUnsavedContentEntity"
  >;
  pageHelper: Pick<
    MobilePageHelperContentScriptInterface,
    "getCurrentPageSaveRequest"
  >;
  scope: ResolvedMobileSidebarPageScope;
  isCurrentScope(): boolean;
}): Promise<ContentEntity | undefined> {
  const { globalLogic, pageHelper, scope } = deps;
  const current = globalLogic.state.contentEntities[scope.pageId];
  if (!current || current.unsaved !== true) {
    return undefined;
  }
  if (!globalLogic.isActionAllowed({ showPricingModal: true })) {
    throw new SaveInsufficientCreditsError();
  }
  const request: unknown = await pageHelper.getCurrentPageSaveRequest();
  if (!deps.isCurrentScope()) {
    throw new Error("The page changed before it could be saved");
  }
  return globalLogic.saveUnsavedContentEntity(
    buildSavePageEntity({ current, pageUrl: scope.pageUrl, request }),
  );
}
