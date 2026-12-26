import { Effect } from "effect";
import { readEffect } from "~/features/core/utils/read-effect";
import type {
  DeleteSharedResourceGrantInput,
  DeleteSharedResourceGrantOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const deleteSharedResourceGrantOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export function deleteSharedResourceGrant(
  input: DeleteSharedResourceGrantInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<DeleteSharedResourceGrantOutput, unknown> {
  return readEffect(() => deps.sharingWorkflow.createLogic(deps)).pipe(
    Effect.flatMap((sharing) => sharing.deleteSharedResourceGrant(input)),
  );
}
