import { Effect } from "effect";
import { readEffect } from "~/features/core/utils/read-effect";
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

export function resolveSharedInvite(
  input: ResolveSharedInviteInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<ResolveSharedInviteOutput, unknown> {
  return readEffect(() => deps.sharingWorkflow.createLogic(deps)).pipe(
    Effect.flatMap((sharing) => sharing.resolveSharedInvite(input)),
    Effect.mapError((error) =>
      error instanceof SharedInviteLookupError
        ? Object.assign(error, {
            httpStatus:
              error.errorCode === "SHARED_INVITE_KEY_REQUIRED" ? 400 : 404,
          })
        : error,
    ),
  );
}
