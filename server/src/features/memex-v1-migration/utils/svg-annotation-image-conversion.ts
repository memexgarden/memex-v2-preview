import { getEnv } from "../../core/utils/env";

export async function convertSvgAnnotationImageToWebp(asset: {
  bytes: Uint8Array;
  contentType: string;
}): Promise<{ bytes: Uint8Array; contentType: string }> {
  const serviceUrl = getEnv("MEDIA_TRANSCRIPTION_WORKER_URL");
  const serviceToken = getEnv("MEDIA_TRANSCRIPTION_SERVICE_TOKEN");
  if (!serviceUrl || !serviceToken) {
    throw new Error(
      "SVG annotation migration requires the configured media transcription worker",
    );
  }
  const response = await fetch(new URL("/convert-image-to-webp", serviceUrl), {
    method: "POST",
    headers: {
      authorization: `Bearer ${serviceToken}`,
      "content-type": asset.contentType,
    },
    body: new Uint8Array(asset.bytes),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    throw new Error(
      `SVG annotation image conversion failed (status ${response.status})`,
    );
  }
  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    contentType: "image/webp",
  };
}
