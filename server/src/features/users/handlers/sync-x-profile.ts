import type { Effect } from "effect";
import type {
  SyncXProfileInput,
  SyncXProfileOutput,
} from "@app/common/features/users/handlers/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export function syncXProfile(
  input: SyncXProfileInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<SyncXProfileOutput, unknown> {
  return deps.usersWorkflow.xProfileSetup.sync({
    input,
    userId: deps.userId,
  });
}

export const syncXProfileOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
};
