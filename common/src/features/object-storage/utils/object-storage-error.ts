export class ObjectStorageError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ObjectStorageError";
  }
}

// Signed uploads go directly from clients to the gateway. Only surface
// known errors here, never a proxy's raw response or the signed URL.
export function getUploadLimitError(
  status: number,
  body: string,
): Error | null {
  if (status !== 413) return null;
  let response: unknown;
  try {
    response = JSON.parse(body);
  } catch {
    // A proxy can also reject a large request with an HTML response.
    return null;
  }
  if (
    response &&
    typeof response === "object" &&
    "code" in response &&
    response.code === "StorageQuotaExceeded"
  ) {
    return new ObjectStorageError(
      "This upload would exceed your storage limit. Free up space before uploading.",
      status,
      response.code,
    );
  }
  return null;
}
