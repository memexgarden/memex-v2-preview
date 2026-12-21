import type { AvailablePlansOutput } from "@app/common/features/entitlements/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import {
  resolveAvailablePlanById,
  resolveBillingCatalog,
} from "../utils/billing-catalog";

export { resolveAvailablePlanById, resolveBillingCatalog };

export async function getAvailablePlans(
  _payload: Record<string, never>,
  deps: FunctionHandlerDeps,
): Promise<AvailablePlansOutput> {
  return deps.availablePlansWorkflow.getAvailablePlans();
}

export const getAvailablePlansOptions: FunctionHandlerOptions = {
  requiresAuth: false,
};

export type { AvailablePlansOutput };
