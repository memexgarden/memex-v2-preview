import type { IncomingHttpHeaders } from "node:http";

// Storage keeps the type the uploader declared, and these routes share the app
// origin, so only inert media types render inline. Same policy as the hosted
// edge router.
const INLINE_ASSET_MIME_TYPE =
  /^(?:image\/(?:avif|bmp|gif|jpeg|png|webp|x-icon|vnd\.microsoft\.icon)|(?:audio|video)\/[a-z0-9.+-]+)$/;
const SVG_MIME_TYPE = "image/svg+xml";
const FALLBACK_ASSET_MIME_TYPE = "application/octet-stream";
const ASSET_CONTENT_SECURITY_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; sandbox";

export function withStoredAssetHeaders(
  headers: IncomingHttpHeaders,
): IncomingHttpHeaders {
  const contentType = headers["content-type"];
  const mimeType = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  const disposition = headers["content-disposition"];
  return {
    ...headers,
    "content-security-policy": ASSET_CONTENT_SECURITY_POLICY,
    "x-content-type-options": "nosniff",
    ...(INLINE_ASSET_MIME_TYPE.test(mimeType)
      ? {}
      : {
          "content-type":
            mimeType === SVG_MIME_TYPE ? mimeType : FALLBACK_ASSET_MIME_TYPE,
          // Keeps the file name of a requested download.
          "content-disposition": /^attachment\b/i.test(disposition ?? "")
            ? disposition
            : "attachment",
        }),
  };
}
