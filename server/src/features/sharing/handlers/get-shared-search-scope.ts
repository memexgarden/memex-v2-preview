import { Effect } from "effect";
import { readEffect } from "~/features/core/utils/read-effect";
import type {
  GetSharedSearchScopeInput,
  GetSharedSearchScopeOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const getSharedSearchScopeOptions: FunctionHandlerOptions = {
  anonymousAccessAllowed: true,
};

export function getSharedSearchScope(
  input: GetSharedSearchScopeInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<GetSharedSearchScopeOutput, unknown> {
  return readEffect(() => deps.sharingWorkflow.createLogic(deps)).pipe(
    Effect.flatMap((sharing) => sharing.getSharedSearchScope(input)),
  );
}
