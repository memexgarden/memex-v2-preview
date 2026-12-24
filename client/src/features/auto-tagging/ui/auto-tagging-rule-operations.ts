import { Effect } from "effect";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { requireAiProvider } from "./auto-tagging-model-operations";
import {
  buildAutoTaggingRuleData,
  getExistingAddTagIds,
  getRuleDraftError,
  hasAiCondition,
  normalizeErrorMessage,
} from "./auto-tagging-manager-helpers";
import type {
  AutoTaggingManagerLogicDeps,
  AutoTaggingManagerState,
} from "./auto-tagging-manager-state";

type BgModules = ExtUIContextType["bgModules"];
type AutoTaggingPlugin =
  ExtUIContextType["globalLogic"]["plugins"]["autoTagging"];

/**
 * Shows the new state of the rule's switch at once and saves it. A failed save
 * takes the switch back. It is reported also when the manager closed in the
 * meantime, because it is a user write.
 */
export function saveRuleEnabled(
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
): Effect.Effect<void, never> {
  const { ruleId, enabled, getEnabledOverrides, applyPatch } = params;
  return Effect.uninterruptible(
    Effect.gen(function* () {
      applyPatch({
        enabledOverrides: { ...getEnabledOverrides(), [ruleId]: enabled },
        errorMessage: null,
      });
      yield* Effect.tryPromise({
        try: () =>
          deps.globalLogic.plugins.autoTagging.updateRule(ruleId, { enabled }),
        catch: (error) => error,
      });
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "Auto-tagging rule enable toggle failed",
              errorClass: "red",
            },
          });
          const { [ruleId]: _reverted, ...enabledOverrides } =
            getEnabledOverrides();
          applyPatch({
            enabledOverrides,
            errorMessage: `Could not ${enabled ? "enable" : "disable"} the rule: ${normalizeErrorMessage(error)}`,
          });
        }),
      ),
    ),
  );
}

/** Checks the draft and builds its write input. A refused draft throws. */
function prepareRuleData(
  deps: AutoTaggingManagerLogicDeps,
  state: AutoTaggingManagerState,
  onError: (message: string | null) => void,
) {
  const addTagIds = getExistingAddTagIds(state);
  const draftError = getRuleDraftError(state, addTagIds);
  if (draftError) {
    onError(draftError);
    throw new Error(draftError);
  }
  // The designer starts with an AI prompt condition, so the check
  // that runs when a condition becomes an AI prompt is not enough.
  if (
    hasAiCondition(state.rulesExpression) &&
    !requireAiProvider(deps.globalLogic)
  ) {
    throw new Error("An AI prompt rule needs an AI subscription.");
  }
  onError(null);
  return buildAutoTaggingRuleData(state, addTagIds);
}

export function saveRuleDraft(
  deps: AutoTaggingManagerLogicDeps,
  {
    state,
    onError,
    onSaved,
  }: {
    state: AutoTaggingManagerState;
    onError: (message: string | null) => void;
    onSaved: (id: string) => void;
  },
) {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const data = yield* Effect.try({
        try: () => prepareRuleData(deps, state, onError),
        catch: (error) => error,
      });
      const id = state.isCreatingRule ? null : state.editingRuleId;
      const plugin = deps.globalLogic.plugins.autoTagging;
      const saved = yield* Effect.tryPromise({
        try: () =>
          id
            ? plugin.updateRule(id, data).then(() => id)
            : plugin.createRule(data),
        catch: (error) => {
          deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "Could not save auto-tagging rule",
              errorClass: "red",
            },
          });
          const message = normalizeErrorMessage(error);
          onError(message);
          return new Error(message, { cause: error });
        },
      });
      onSaved(saved);
    }),
  );
}

export const DELETE_RULE_QUESTION = {
  title: "Delete auto-tag rule",
  description: "Delete this auto-tag rule?",
  confirmLabel: "Delete",
};

/** Rule W: a submitted deletion finishes and reports its failure after cleanup. */
export function deleteRule(
  deps: AutoTaggingManagerLogicDeps,
  {
    ruleId,
    onError,
    onDeleted,
  }: {
    ruleId: string;
    onError: (message: string | null) => void;
    onDeleted: () => void;
  },
): Effect.Effect<void, Error> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      onError(null);
      yield* Effect.tryPromise({
        try: () => deps.globalLogic.plugins.autoTagging.deleteRule(ruleId),
        catch: (error) => {
          deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "Could not delete auto-tagging rule",
              errorClass: "red",
            },
          });
          const message = normalizeErrorMessage(error);
          onError(message);
          return new Error(message, { cause: error });
        },
      });
      onDeleted();
    }),
  );
}
