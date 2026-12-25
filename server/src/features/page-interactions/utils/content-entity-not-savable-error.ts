/** A save named an ID that is not free for this account. Says nothing about the stored item. */
export class ContentEntityNotSavableError extends Error {
  readonly errorCode = "SAVE_CONTENT_NOT_ALLOWED";
  readonly httpStatus = 403;

  constructor() {
    super("This item cannot be saved to your account.");
    this.name = "ContentEntityNotSavableError";
  }
}
