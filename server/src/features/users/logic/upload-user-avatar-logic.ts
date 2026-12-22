import { getMemexUserAvatarAssetPath } from "~/features/users/utils/user-avatar-url";
import type {
  UploadUserAvatarInput,
  UploadUserAvatarOutput,
} from "@app/common/features/users/cloud-functions/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendStorageModules } from "~/features/core/storage/types";

const ALLOWED_AVATAR_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
]);

function normalizeAvatarMimeType(candidate: string | null | undefined): string {
  const normalized = candidate?.split(";")[0]?.trim().toLowerCase();
  if (normalized === "image/jpg") {
    return "image/jpeg";
  }

  if (normalized && ALLOWED_AVATAR_MIME_TYPES.has(normalized)) {
    return normalized;
  }

  throw new Error("Unsupported avatar image type");
}

type UploadUserAvatarDeps = {
  storage: Pick<BackendStorageModules, "users">;
};

export class UploadUserAvatarLogic extends Logic<
  UploadUserAvatarDeps,
  Record<string, never>
> {
  constructor(deps: UploadUserAvatarDeps) {
    super({ deps, initialState: {} });
  }

  async execute({
    input,
    userId,
  }: {
    input: UploadUserAvatarInput;
    userId: string | null;
  }): Promise<UploadUserAvatarOutput> {
    const { storage } = this.deps;
    if (!userId) {
      throw new Error("User must be authenticated");
    }

    if (!input.bytesBase64 || input.bytesBase64.length === 0) {
      throw new Error("Avatar image bytes are empty");
    }

    const buffer = Buffer.from(input.bytesBase64, "base64");
    if (buffer.length === 0) {
      throw new Error("Avatar image bytes are empty");
    }

    const contentType = normalizeAvatarMimeType(input.mimeType);
    const path = getMemexUserAvatarAssetPath(userId);
    await storage.users.uploadUserImageAsset({
      path,
      bytes: buffer,
      contentType,
    });

    return {
      path,
      mimeType: contentType,
    };
  }
}
