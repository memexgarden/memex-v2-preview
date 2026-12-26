/** For a server of which only the ID is known. */
export const SERVER_NOT_IN_LIST = "The Memex server is no longer in the list.";

/** Names the server, because the list does not show it any more. */
export const nameServerNotInList = (publicOrigin: string) =>
  `${new URL(publicOrigin).host} is no longer in the list of Memex servers.`;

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
