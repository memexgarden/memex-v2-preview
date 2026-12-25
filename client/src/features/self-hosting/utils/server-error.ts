export const SERVER_NOT_IN_LIST = "This Memex server is no longer in the list.";

/**
 * A failure in words for the person who uses the server. Error reports drop the
 * message and the cause and keep `code` and `status`, so those two name the
 * technical reason.
 */
export function createServerError(
  message: string,
  {
    code,
    status,
    cause,
  }: { code?: string; status?: number; cause?: unknown } = {},
): Error {
  return Object.assign(new Error(message, { cause }), { code, status });
}
