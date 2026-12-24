import type {
  CreateAutoTaggingRuleInput,
  CreateAutoTaggingRuleOutput,
  ListAutoTaggingRulesInput,
  ListAutoTaggingRulesOutput,
} from "@app/common/features/auto-tagging/types";
import { runHandlerEffect } from "../../core/handlers/handler-effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export const listAutoTaggingRulesOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export const createAutoTaggingRuleOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

function requireUserId(deps: FunctionHandlerDeps): string {
  if (!deps.userId) {
    throw new Error("Authentication required");
  }

  return deps.userId;
}

export async function listAutoTaggingRules(
  _input: ListAutoTaggingRulesInput,
  deps: FunctionHandlerDeps,
): Promise<ListAutoTaggingRulesOutput> {
  const userId = requireUserId(deps);
  const rules = await deps.autoTaggingRulesWorkflow.createLogic(deps);
  return runHandlerEffect(rules.list(userId), deps.request);
}

export async function createAutoTaggingRule(
  input: CreateAutoTaggingRuleInput,
  deps: FunctionHandlerDeps,
): Promise<CreateAutoTaggingRuleOutput> {
  const userId = requireUserId(deps);
  const rules = await deps.autoTaggingRulesWorkflow.createLogic(deps);
  return rules.create(input, userId);
}
