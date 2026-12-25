/** An answer of the database or its gateway without a body has no message. */
const NO_MESSAGE = "The request failed. Try again.";

/** The message of an error, or a readable text when it has none. */
export function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.trim() ? message : NO_MESSAGE;
}
