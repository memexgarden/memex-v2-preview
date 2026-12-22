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

export async function claimSharedResourceInvite(
  input: ClaimSharedResourceInviteInput,
  deps: FunctionHandlerDeps,
): Promise<ClaimSharedResourceInviteOutput> {
  if (!deps.userId) {
    throw new Error("User not authenticated");
  }

  const inviteClaim = await deps.sharedInviteClaimWorkflow.createLogic(deps);
  return inviteClaim.execute({
    input,
    userId: deps.userId,
  });
}
