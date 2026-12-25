import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import type { ImageAnalysisLogic } from "~/features/images/logic/image-analysis-logic";
import { PrepareImageUploadLogic } from "~/features/images/logic/prepare-image-upload-logic";
import { UploadImageLogic } from "~/features/images/logic/upload-image-logic";
import type {
  ImageAnalysisWorkflow,
  PrepareImageUploadWorkflow,
  UploadImageWorkflow,
} from "~/features/images/types";

export function createImageAnalysisWorkflow(
  imageAnalysis: Pick<ImageAnalysisLogic, keyof ImageAnalysisWorkflow>,
): ImageAnalysisWorkflow {
  return {
    analyzeImage: (input, options) =>
      runBoundaryEffect(imageAnalysis.analyzeImage(input), options),
    analyzeRemoteImageForIndexing: (params, options) =>
      runBoundaryEffect(
        imageAnalysis.analyzeRemoteImageForIndexing(params),
        options,
      ),
    analyzeTransformedStorageImage: (params, options) =>
      runBoundaryEffect(
        imageAnalysis.analyzeTransformedStorageImage(params),
        options,
      ),
    downloadTransformedStorageImage: (params) =>
      runBoundaryEffect(imageAnalysis.downloadTransformedStorageImage(params)),
  };
}

export function createPrepareImageUploadWorkflow(
  images: ConstructorParameters<typeof PrepareImageUploadLogic>[0]["images"],
): PrepareImageUploadWorkflow {
  return new PrepareImageUploadLogic({ images });
}

export function createUploadImageWorkflow({
  images,
  services,
}: ConstructorParameters<typeof UploadImageLogic>[0]): UploadImageWorkflow {
  const uploadImage = new UploadImageLogic({ images, services });

  return (input, deps) =>
    runBoundaryEffect(
      uploadImage.execute({
        input,
        userId: deps.userId,
        saveContentEntity: (payload) =>
          deps.sharingRuntimeWorkflow.saveContentEntity(payload, deps),
        syncSearchContentUserIds: (contentId) =>
          deps.searchWorkflow.syncSearchContentUserIds({
            deps,
            contentId,
          }),
      }),
    );
}
