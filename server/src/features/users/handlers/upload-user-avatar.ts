import type { Effect } from "effect";
import type {
  UploadUserAvatarInput,
  UploadUserAvatarOutput,
} from "@app/common/features/users/handlers/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const uploadUserAvatarOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export function uploadUserAvatar(
  input: UploadUserAvatarInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<UploadUserAvatarOutput, unknown> {
  return deps.usersWorkflow.uploadUserAvatar.execute({
    input,
    userId: deps.userId,
  });
}
