import { Effect } from "effect";
import { readEffect } from "~/features/core/utils/read-effect";
import type {
  ClaimSharedResourceInviteInput,
  ClaimSharedResourceInviteOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const claimSharedResourceInviteOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export function claimSharedResourceInvite(
  input: ClaimSharedResourceInviteInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<ClaimSharedResourceInviteOutput, unknown> {
  const { userId } = deps;
  if (!userId) {
    return Effect.fail(new Error("User not authenticated"));
  }
  return readEffect(() =>
    deps.sharedInviteClaimWorkflow.createLogic(deps),
  ).pipe(Effect.flatMap((claim) => claim.execute({ input, userId })));
}
