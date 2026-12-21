import type { SyncMobilePurchaseOutput } from "@app/common/features/entitlements/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export async function syncMobilePurchase(
  _payload: Record<string, never>,
  deps: FunctionHandlerDeps,
): Promise<SyncMobilePurchaseOutput> {
  return deps.mobilePurchaseWorkflow.syncMobilePurchase(deps.userId);
}

export const syncMobilePurchaseOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
};
