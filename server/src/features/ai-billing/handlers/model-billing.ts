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

export const modelBillingReadOptions: FunctionHandlerOptions = {
  ...authenticatedModelBillingOptions,
  cancelOnDisconnect: true,
};

export function getModelCreditBalanceFunction(
  _input: Record<string, never>,
  deps: FunctionHandlerDeps,
) {
  return deps.modelBillingWorkflow.getModelCreditBalance(
    requireUserId(deps.userId),
  );
}

export function getModelCreditActivity(
  _input: Record<string, never>,
  deps: FunctionHandlerDeps,
) {
  return deps.modelBillingWorkflow.getModelCreditActivity(
    requireUserId(deps.userId),
  );
}

export function setOpenRouterCredential(
  input: { apiKey?: string },
  deps: FunctionHandlerDeps,
) {
  return deps.modelBillingWorkflow.setOpenRouterCredential({
    userId: requireUserId(deps.userId),
    apiKey: input.apiKey,
  });
}

export function deleteOpenRouterCredential(
  _input: Record<string, never>,
  deps: FunctionHandlerDeps,
) {
  return deps.modelBillingWorkflow.deleteOpenRouterCredential(
    requireUserId(deps.userId),
  );
}

export function getOpenRouterCredentialStatus(
  _input: Record<string, never>,
  deps: FunctionHandlerDeps,
) {
  return deps.modelBillingWorkflow.getOpenRouterCredentialStatus(
    requireUserId(deps.userId),
  );
}
