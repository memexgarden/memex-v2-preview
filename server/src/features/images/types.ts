import type { Effect } from "effect";
import type {
  PrepareImageUploadInput,
  PrepareImageUploadOutput,
  UploadImageInput,
  UploadImageOutput,
} from "@app/common/features/images/types";
import type { BackendServicesModules } from "../core/types";
import type { ImageRenderProfileId } from "../core/utils/image-url";
import type { FunctionHandlerDeps } from "../core/handlers/types";

export interface FetchImageProxyInput {
  url: string;
}

export interface FetchImageProxyOutput {
  bytesBase64: string;
  mimeType: string;
}

export interface ImageProxyWorkflow {
  execute(params: {
    input: FetchImageProxyInput;
    getApiUrl: () => string;
  }): Effect.Effect<FetchImageProxyOutput, unknown>;
}

export interface PrepareImageUploadWorkflow {
  execute(params: {
    input: PrepareImageUploadInput;
    userId: string;
  }): Promise<PrepareImageUploadOutput>;
}

export type UploadImageWorkflow = (
  input: UploadImageInput,
  deps: FunctionHandlerDeps,
) => Promise<UploadImageOutput>;

export type ImageAnalysisInput = { mimeType: string; bytesBase64: string };

export type ImageAnalysisResult = {
  content: string;
  usageMetadata: NonNullable<
    Awaited<ReturnType<BackendServicesModules["openRouter"]["chat"]>>["usage"]
  >;
};

export interface ImageAnalysisWorkflow {
  analyzeImage(
    input: ImageAnalysisInput,
    options?: { signal?: AbortSignal },
  ): Promise<ImageAnalysisResult>;
  analyzeRemoteImageForIndexing(
    params: { sourceUrl: string },
    options?: { signal?: AbortSignal },
  ): Promise<string | undefined>;
  analyzeTransformedStorageImage(
    params: { path: string; profile?: ImageRenderProfileId },
    options?: { signal?: AbortSignal },
  ): Promise<string | undefined>;
  downloadTransformedStorageImage(params: {
    path: string;
    profile?: ImageRenderProfileId;
  }): Promise<ImageAnalysisInput>;
}

export interface PublicImageLogicInterface {
  execute(): Effect.Effect<Response, unknown>;
}

export class ImageRenderError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ImageRenderError";
  }
}
