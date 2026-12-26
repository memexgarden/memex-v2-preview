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

export const resolveSharedInviteOptions: FunctionHandlerOptions = {
  anonymousAccessAllowed: true,
};

export function resolveSharedInvite(
  input: ResolveSharedInviteInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<ResolveSharedInviteOutput, unknown> {
  return readEffect(() => deps.sharingWorkflow.createLogic(deps)).pipe(
    Effect.flatMap((sharing) => sharing.resolveSharedInvite(input)),
  );
}
