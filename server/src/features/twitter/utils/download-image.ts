import type { RemoteImageServiceInterface } from "../../images/services/remote-image-service";

export async function downloadImageAsBase64(
  service: RemoteImageServiceInterface,
  url: string,
): Promise<{ bytesBase64: string; mimeType: string } | undefined> {
  return service.downloadAsBase64(url);
}
