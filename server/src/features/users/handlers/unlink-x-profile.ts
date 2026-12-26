import type { Effect } from "effect";
import type {
  UnlinkXProfileInput,
  UnlinkXProfileOutput,
} from "@app/common/features/users/handlers/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const unlinkXProfileOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
};

export function unlinkXProfile(
  _input: UnlinkXProfileInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<UnlinkXProfileOutput, unknown> {
  return deps.usersWorkflow.unlinkXProfile.execute({
    userId: deps.userId,
    request: deps.request,
    getApiUrl: () => deps.getApiUrl(),
  });
}
