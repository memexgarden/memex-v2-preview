import type { UploadImageOutput } from "@app/common/features/images/types";
import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type { RpcCallOptions } from "@/features/web-extension-rpc/types";
import type { ImageRenderProfileId } from "@app/common/features/image-support/utils/image-url";

export type ImageSupportEvent =
  | {
      type: "entityCreated";
      entity: UploadImageOutput["entity"];
    }
  | {
      type: "imageUploadProgress";
      progressEventId: string;
      progress: number;
    }
  | {
      type: "imageUploadProcessing";
      progressEventId: string;
    }
  | {
      type: "referenceImageUploadFailed";
      imageId: string;
      willRetry: boolean;
    };

export interface UploadImageParams {
  id: string;
  bytes: ArrayBuffer | string;
  mimeType: string;
  expectedUserId?: string;
  fileName?: string;
  skipContentEntitySave?: boolean;
  description?: string;
  originalUrl?: string;
  isReference?: boolean;
  sourceUrl?: string;
  sourceTitle?: string;
  progressEventId?: string;
}

export type RecoverableImageUploadParams = UploadImageParams & {
  skipContentEntitySave: true;
  recoverable: true;
};

export interface ReferenceImageUpload {
  staged: boolean;
}

export interface UploadImageResult {
  success: boolean;
  entity: UploadImageOutput["entity"];
  /** The account that has the image. */
  userId: string;
}

export interface FetchImageParams {
  url: string;
  profile?: ImageRenderProfileId;
  maxAgeMs?: number;
  bypassRecentFailure?: boolean;
}

export interface FetchImageResult {
  bytesBase64: string;
  mimeType: string;
}

export interface ImageSupportBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<ImageSupportEvent> {
  uploadImage(
    params: RecoverableImageUploadParams,
  ): Promise<ReferenceImageUpload>;
  uploadImage(params: UploadImageParams): Promise<UploadImageResult>;
  fetchImage(
    params: FetchImageParams,
    options?: RpcCallOptions,
  ): Promise<FetchImageResult>;
  invalidateImage(url: string): Promise<void>;
}

export interface ImageSupportBackgroundState {}
