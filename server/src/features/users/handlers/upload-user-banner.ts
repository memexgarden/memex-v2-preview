import type {
  UploadUserBannerInput,
  UploadUserBannerOutput,
} from "@app/common/features/users/cloud-functions/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const uploadUserBannerOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function uploadUserBanner(
  input: UploadUserBannerInput,
  deps: FunctionHandlerDeps,
): Promise<UploadUserBannerOutput> {
  return deps.usersWorkflow.uploadUserBanner.execute({
    input,
    userId: deps.userId,
  });
}
