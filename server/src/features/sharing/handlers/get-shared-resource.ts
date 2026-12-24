import { Effect } from "effect";
import { readEffect } from "~/features/core/utils/read-effect";
import type {
  GetSharedResourceInput,
  GetSharedResourceOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const getSharedResourceOptions: FunctionHandlerOptions = {
  anonymousAccessAllowed: true,
};

export function getSharedResource(
  input: GetSharedResourceInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<GetSharedResourceOutput, unknown> {
  return readEffect(() => deps.sharingWorkflow.createLogic(deps)).pipe(
    Effect.flatMap((sharing) => sharing.getSharedResource(input)),
  );
}
