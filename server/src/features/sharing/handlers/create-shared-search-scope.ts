import { Effect } from "effect";
import { readEffect } from "~/features/core/utils/read-effect";
import type {
  CreateSharedSearchScopeInput,
  CreateSharedSearchScopeOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerOptions,
  FunctionHandlerDeps,
} from "~/features/core/handlers/types";

export const createSharedSearchScopeOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export function createSharedSearchScope(
  input: CreateSharedSearchScopeInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<CreateSharedSearchScopeOutput, unknown> {
  return readEffect(() => deps.sharingWorkflow.createLogic(deps)).pipe(
    Effect.flatMap((sharing) => sharing.createSharedSearchScope(input)),
  );
}
