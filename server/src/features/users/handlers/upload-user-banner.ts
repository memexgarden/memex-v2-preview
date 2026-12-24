import type { Effect } from "effect";
import type {
  UploadUserBannerInput,
  UploadUserBannerOutput,
} from "@app/common/features/users/handlers/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const uploadUserBannerOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export function uploadUserBanner(
  input: UploadUserBannerInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<UploadUserBannerOutput, unknown> {
  return deps.usersWorkflow.uploadUserBanner.execute({
    input,
    userId: deps.userId,
  });
}
