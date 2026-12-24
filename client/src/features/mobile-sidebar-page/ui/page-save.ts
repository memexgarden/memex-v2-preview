import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import type { MobilePageHelperContentScriptInterface } from "@/features/in-page-ui/ui/page-helper/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { buildSavePageEntity } from "./page-entity-helpers";
import type { ResolvedMobileSidebarPageScope } from "../types";

/**
 * Saves the page with the page helper's save request. The page's fields
 * are untrusted: its URL and ids come from the app's page context, and
 * the save needs credits like the in-page save did.
 */
export function savePageWithHelper(deps: {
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
}): Effect.Effect<ContentEntity | undefined, unknown> {
  const { globalLogic, pageHelper, scope } = deps;
  return Effect.gen(function* () {
    const current = yield* Effect.try({
      try: () => {
        const entity = globalLogic.state.contentEntities[scope.pageId];
        if (!entity || entity.unsaved !== true) return undefined;
        if (!globalLogic.isActionAllowed({ showPricingModal: true })) {
          throw new SaveInsufficientCreditsError();
        }
        return entity;
      },
      catch: (error) => error,
    });
    if (!current) return undefined;
    const request: unknown = yield* cacheRead(() =>
      pageHelper.getCurrentPageSaveRequest(),
    );
    return yield* cacheRead(async () => {
      if (!deps.isCurrentScope()) {
        throw new Error("The page changed before it could be saved");
      }
      return globalLogic.saveUnsavedContentEntity(
        buildSavePageEntity({ current, pageUrl: scope.pageUrl, request }),
      );
    });
  });
}
