import type { Effect } from "effect";
import type { RestoreIOSPurchaseOutput } from "@app/common/features/entitlements/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export function restoreIOSPurchase(
  _payload: Record<string, never>,
  deps: FunctionHandlerDeps,
): Effect.Effect<RestoreIOSPurchaseOutput, unknown> {
  return deps.mobilePurchaseWorkflow.restoreIOSPurchase(deps.userId);
}

export const restoreIOSPurchaseOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
};
