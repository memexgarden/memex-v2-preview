import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { normalizeErrorMessage } from "./auto-tagging-manager-helpers";
import type { AutoTaggingManagerState } from "./auto-tagging-manager-state";

type BgModules = ExtUIContextType["bgModules"];
type AutoTaggingPlugin =
  ExtUIContextType["globalLogic"]["plugins"]["autoTagging"];

/**
 * Shows the new state of the rule's switch at once and saves it. A failed save
 * takes the switch back. It is reported also when the manager closed in the
 * meantime, because it is a user write.
 */
export async function saveRuleEnabled(
  deps: {
    bgModules: Pick<BgModules, "errorHandling">;
    globalLogic: {
      plugins: { autoTagging: Pick<AutoTaggingPlugin, "updateRule"> };
    };
  },
  params: {
    ruleId: string;
    enabled: boolean;
    getEnabledOverrides: () => AutoTaggingManagerState["enabledOverrides"];
    applyPatch: (
      patch: Partial<
        Pick<AutoTaggingManagerState, "enabledOverrides" | "errorMessage">
      >,
    ) => void;
  },
): Promise<void> {
  const { ruleId, enabled, getEnabledOverrides, applyPatch } = params;
  applyPatch({
    enabledOverrides: { ...getEnabledOverrides(), [ruleId]: enabled },
    errorMessage: null,
  });
  try {
    await deps.globalLogic.plugins.autoTagging.updateRule(ruleId, { enabled });
  } catch (error) {
    deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "Auto-tagging rule enable toggle failed",
        errorClass: "red",
      },
    });
    const { [ruleId]: _reverted, ...enabledOverrides } = getEnabledOverrides();
    applyPatch({
      enabledOverrides,
      errorMessage: `Could not ${enabled ? "enable" : "disable"} the rule: ${normalizeErrorMessage(error)}`,
    });
  }
}
