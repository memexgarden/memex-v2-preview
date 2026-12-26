/** CloudFunctionsService keeps the failed HTTP response on the original error. */
export function getFailedStatus(error: unknown): number | undefined {
  const cause = error instanceof Error ? error.cause : error;
  if (!cause || typeof cause !== "object" || !("context" in cause)) return;
  const response = cause.context;
  return response instanceof Response ? response.status : undefined;
}

/** The server does not accept this request, also not in a later retry. */
export function isRejectedCloudRequest(error: unknown): boolean {
  return (
    isUnprocessedCloudRequest(error) &&
    ![401, 425, 429].includes(getFailedStatus(error) ?? 0)
  );
}

/** The server changed nothing. After a timeout (408) that is not known. */
export function isUnprocessedCloudRequest(error: unknown): boolean {
  const status = getFailedStatus(error) ?? 0;
  return status >= 400 && status < 500 && status !== 408;
}
