import { ImagesService } from "../../images/services/images-service";
import type { ImagesServiceInterface } from "../../images/services/types";
import { runBoundaryEffect } from "../utils/boundary-effect";

export function createImagesService(
  deps: ConstructorParameters<typeof ImagesService>[0],
): ImagesServiceInterface {
  const images = new ImagesService(deps);
  return {
    fetchRemoteImageAsset: (sourceUrl) =>
      runBoundaryEffect(images.fetchRemoteImageAssetEffect(sourceUrl)),
    fetchImageProxyAsset: images.fetchImageProxyAsset.bind(images),
    tryFetchTransformedImageAsset:
      images.tryFetchTransformedImageAsset.bind(images),
    fetchRemoteImageForAnalysis:
      images.fetchRemoteImageForAnalysis.bind(images),
  };
}
