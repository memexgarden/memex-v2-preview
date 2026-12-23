import { fillMissingModelCatalogs } from "../../core/handlers/fill-missing-model-catalogs";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

function requireUserId(userId: string | null): string {
  if (!userId) {
    throw new Error("Authentication is required");
  }
  return userId;
}

export const authenticatedModelBillingOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
};

export async function getModelCreditBalanceFunction(
  _input: Record<string, never>,
  deps: FunctionHandlerDeps,
) {
  return deps.modelBillingWorkflow.getModelCreditBalance(
    requireUserId(deps.userId),
  );
}

export async function getModelCreditActivity(
  _input: Record<string, never>,
  deps: FunctionHandlerDeps,
) {
  return deps.modelBillingWorkflow.getModelCreditActivity(
    requireUserId(deps.userId),
  );
}

export async function setOpenRouterCredential(
  input: { apiKey?: string },
  deps: FunctionHandlerDeps,
) {
  const userId = requireUserId(deps.userId);
  const result = await deps.modelBillingWorkflow.setOpenRouterCredential({
    userId,
    apiKey: input.apiKey,
  });
  fillMissingModelCatalogs(deps, userId);
  return result;
}

export async function deleteOpenRouterCredential(
  _input: Record<string, never>,
  deps: FunctionHandlerDeps,
) {
  return deps.modelBillingWorkflow.deleteOpenRouterCredential(
    requireUserId(deps.userId),
  );
}

export async function getOpenRouterCredentialStatus(
  _input: Record<string, never>,
  deps: FunctionHandlerDeps,
) {
  return deps.modelBillingWorkflow.getOpenRouterCredentialStatus({
    userId: requireUserId(deps.userId),
    signal: deps.request.signal,
  });
}
