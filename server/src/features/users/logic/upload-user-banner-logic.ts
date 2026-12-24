import { Effect } from "effect";
import type {
  UploadUserBannerInput,
  UploadUserBannerOutput,
} from "@app/common/features/users/handlers/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendStorageModules } from "../../core/types";
import { UserBannerPlugin } from "./user-banner-plugin";

type UploadUserBannerDeps = {
  storage: Pick<BackendStorageModules, "users">;
};

export class UploadUserBannerLogic extends Logic<
  UploadUserBannerDeps,
  Record<string, never>,
  never,
  { banner: UserBannerPlugin }
> {
  constructor(deps: UploadUserBannerDeps) {
    super({
      deps,
      initialState: {},
      plugins: {
        banner: ({ storage }) =>
          new UserBannerPlugin({ storage: storage.users }),
      },
    });
  }

  execute({
    input,
    userId,
  }: {
    input: UploadUserBannerInput;
    userId: string | null;
  }): Effect.Effect<UploadUserBannerOutput, unknown> {
    if (!userId) {
      return Effect.fail(new Error("User must be authenticated"));
    }

    if (!input.bytesBase64 || input.bytesBase64.length === 0) {
      return Effect.fail(new Error("Banner image bytes are empty"));
    }

    const buffer = Buffer.from(input.bytesBase64, "base64");
    if (buffer.length === 0) {
      return Effect.fail(new Error("Banner image bytes are empty"));
    }

    return this.plugins.banner.upload({
      userId,
      bytes: buffer,
      mimeType: input.mimeType,
    });
  }
}
