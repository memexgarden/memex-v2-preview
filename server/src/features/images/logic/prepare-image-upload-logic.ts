import { Logic } from "@app/common/features/core/logic/logic";
import type {
  PrepareImageUploadInput,
  PrepareImageUploadOutput,
} from "@app/common/features/images/functions/types";
import { isUuidString } from "@app/common/features/page-interactions/id-policy";
import type { ImagesStorageInterface } from "../storage/images-storage";

const IMAGE_STORAGE_BUCKET = "images";

function normalizeImageMimeType(mimeType: string): string {
  return mimeType.split(";")[0]?.trim().toLowerCase() || "";
}

function assertSupportedImageMimeType(mimeType: string): void {
  if (
    mimeType === "image/jpeg" ||
    mimeType === "image/png" ||
    mimeType === "image/webp" ||
    mimeType === "image/gif"
  ) {
    return;
  }

  throw new Error("Image uploads must be PNG, JPEG, GIF, or WebP files");
}

interface PrepareImageUploadLogicProps {
  images: ImagesStorageInterface;
}

export class PrepareImageUploadLogic extends Logic<
  PrepareImageUploadLogicProps,
  Record<string, never>
> {
  constructor(deps: PrepareImageUploadLogicProps) {
    super({ deps, initialState: {} });
  }

  async execute(params: {
    input: PrepareImageUploadInput;
    userId: string;
  }): Promise<PrepareImageUploadOutput> {
    const { input, userId } = params;
    const contentEntityId = input.contentEntityId?.trim();
    if (!isUuidString(contentEntityId)) {
      throw new Error("contentEntityId must be a valid UUID");
    }

    const mimeType = normalizeImageMimeType(input.mimeType);
    assertSupportedImageMimeType(mimeType);

    const storagePath = `images/${userId}/${contentEntityId}`;
    const data = await this.deps.images.createSignedImageUploadUrl(storagePath);

    return {
      bucket: IMAGE_STORAGE_BUCKET,
      storagePath,
      signedUploadUrl: data.signedUrl,
      signedUploadToken: data.token,
    };
  }
}
