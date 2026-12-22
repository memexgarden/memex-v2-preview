import type {
  ResolveSharedInviteInput,
  ResolveSharedInviteOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { SharedInviteLookupError } from "../utils/shared-invite-lookup-error";

export const resolveSharedInviteOptions: FunctionHandlerOptions = {
  anonymousAccessAllowed: true,
};

export async function resolveSharedInvite(
  input: ResolveSharedInviteInput,
  deps: FunctionHandlerDeps,
): Promise<ResolveSharedInviteOutput> {
  try {
    const sharing = await deps.sharingWorkflow.createLogic(deps);
    return await sharing.resolveSharedInvite(input);
  } catch (error) {
    if (error instanceof SharedInviteLookupError) {
      Object.assign(error, {
        httpStatus:
          error.errorCode === "SHARED_INVITE_KEY_REQUIRED" ? 400 : 404,
      });
    }
    throw error;
  }
}
