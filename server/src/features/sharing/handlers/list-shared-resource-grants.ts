import { runHandlerEffect } from "~/features/core/handlers/handler-effect";
import type {
  ListSharedResourceGrantsInput,
  ListSharedResourceGrantsOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const listSharedResourceGrantsOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  cancelOnDisconnect: true,
};

export async function listSharedResourceGrants(
  input: ListSharedResourceGrantsInput,
  deps: FunctionHandlerDeps,
): Promise<ListSharedResourceGrantsOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return runHandlerEffect(
    sharing.listSharedResourceGrants(input),
    deps.request,
  );
}
