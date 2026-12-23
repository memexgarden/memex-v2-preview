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
    analyzeImage: imageAnalysis.analyzeImage.bind(imageAnalysis),
    analyzeRemoteImageForIndexing:
      imageAnalysis.analyzeRemoteImageForIndexing.bind(imageAnalysis),
    analyzeTransformedStorageImage:
      imageAnalysis.analyzeTransformedStorageImage.bind(imageAnalysis),
    downloadTransformedStorageImage:
      imageAnalysis.downloadTransformedStorageImage.bind(imageAnalysis),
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
    });
}
