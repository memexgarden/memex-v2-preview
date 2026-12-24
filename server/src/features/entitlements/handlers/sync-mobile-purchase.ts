import type { Effect } from "effect";
import type { SyncMobilePurchaseOutput } from "@app/common/features/entitlements/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export function syncMobilePurchase(
  _payload: Record<string, never>,
  deps: FunctionHandlerDeps,
): Effect.Effect<SyncMobilePurchaseOutput, unknown> {
  return deps.mobilePurchaseWorkflow.syncMobilePurchase(deps.userId);
}

export const syncMobilePurchaseOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
};
