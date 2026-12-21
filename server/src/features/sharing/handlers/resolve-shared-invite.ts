import type {
  ResolveSharedInviteInput,
  ResolveSharedInviteOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { SharingLogic } from "../logic/sharing-logic";
import { SharedInviteLookupError } from "../utils/shared-invite-lookup-error";

export const resolveSharedInviteOptions: FunctionHandlerOptions = {
  anonymousAccessAllowed: true,
};

export async function resolveSharedInvite(
  input: ResolveSharedInviteInput,
  deps: FunctionHandlerDeps,
): Promise<ResolveSharedInviteOutput> {
  try {
    return await new SharingLogic(deps).resolveSharedInvite(input);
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
