import { Effect } from "effect";
import { readEffect } from "~/features/core/utils/read-effect";
import type {
  ExecuteSharedSearchInput,
  ExecuteSharedSearchOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const executeSharedSearchOptions: FunctionHandlerOptions = {
  anonymousAccessAllowed: true,
  cancelOnDisconnect: true,
};

export function executeSharedSearch(
  input: ExecuteSharedSearchInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<ExecuteSharedSearchOutput, unknown> {
  return readEffect(() => deps.sharingWorkflow.createLogic(deps)).pipe(
    Effect.flatMap((sharing) => sharing.executeSharedSearch(input)),
  );
}
