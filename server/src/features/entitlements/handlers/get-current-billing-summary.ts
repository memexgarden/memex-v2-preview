import type { Effect } from "effect";
import type { CurrentBillingSummary } from "@app/common/features/entitlements/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export function getCurrentBillingSummary(
  _payload: Record<string, never>,
  deps: FunctionHandlerDeps,
): Effect.Effect<CurrentBillingSummary, unknown> {
  return deps.billingSummaryWorkflow.getCurrentBillingSummary(deps.userId);
}

export const getCurrentBillingSummaryOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
  cancelOnDisconnect: true,
};
