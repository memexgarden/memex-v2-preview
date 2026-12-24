/** Without a 4xx status the server replaces the message with a generic one. */
export function badRequest(message: string): Error {
  return Object.assign(new Error(message), { httpStatus: 400 });
}
