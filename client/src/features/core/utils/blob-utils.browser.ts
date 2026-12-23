import type { BrowserFileServiceInterface } from "@/features/ui-environment/services/types";

export async function blobToBase64(
  blob: Blob,
  browserFileService: Pick<BrowserFileServiceInterface, "readBlobAsDataUrl">,
): Promise<string> {
  const dataUrl = await browserFileService.readBlobAsDataUrl(blob);
  return dataUrl.split(",")[1];
}
