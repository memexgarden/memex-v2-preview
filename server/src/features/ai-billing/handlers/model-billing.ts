import { Effect } from "effect";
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
  const userId = requireUserId(deps.userId);
  return deps.modelBillingWorkflow
    .setOpenRouterCredential({ userId, apiKey: input.apiKey })
    .pipe(
      Effect.tap(() =>
        Effect.sync(() => fillMissingModelCatalogs(deps, userId)),
      ),
    );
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
