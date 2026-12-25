/** An answer of the database or its gateway without a body has no message. */
const NO_MESSAGE = "The request failed. Try again.";

export function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.trim() ? message : NO_MESSAGE;
}
