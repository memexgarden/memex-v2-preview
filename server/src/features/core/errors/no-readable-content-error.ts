/** The item was read, but it has no text, such as a scanned PDF. */
export class NoReadableContentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoReadableContentError";
  }
}
