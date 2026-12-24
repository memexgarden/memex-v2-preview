import { Effect } from "effect";
import { readEffect } from "~/features/core/utils/read-effect";
import type {
  CreateSharedLibraryEntryInviteInput,
  CreateSharedLibraryEntryInviteOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const createSharedLibraryEntryInviteOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export function createSharedLibraryEntryInvite(
  input: CreateSharedLibraryEntryInviteInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<CreateSharedLibraryEntryInviteOutput, unknown> {
  return readEffect(() => deps.sharingWorkflow.createLogic(deps)).pipe(
    Effect.flatMap((sharing) => sharing.createSharedLibraryEntryInvite(input)),
  );
}
