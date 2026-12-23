// Storage keeps the type the uploader declared, and these routes share the app
// origin, so only inert media types render inline.
const INLINE_ASSET_MIME_TYPE =
  /^(?:image\/(?:avif|bmp|gif|jpeg|png|webp|x-icon|vnd\.microsoft\.icon)|(?:audio|video)\/[a-z0-9.+-]+)$/;
const SVG_MIME_TYPE = "image/svg+xml";
const FALLBACK_ASSET_MIME_TYPE = "application/octet-stream";
const ASSET_CONTENT_SECURITY_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; sandbox";

export const withStoredAssetHeaders = (response: Response): Response => {
  const headers = new Headers(response.headers);
  const mimeType =
    headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
  headers.set("content-security-policy", ASSET_CONTENT_SECURITY_POLICY);
  headers.set("x-content-type-options", "nosniff");
  if (!INLINE_ASSET_MIME_TYPE.test(mimeType)) {
    headers.set(
      "content-type",
      mimeType === SVG_MIME_TYPE ? mimeType : FALLBACK_ASSET_MIME_TYPE,
    );
    // Keeps the file name of a requested download.
    if (!/^attachment\b/i.test(headers.get("content-disposition") ?? "")) {
      headers.set("content-disposition", "attachment");
    }
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};
