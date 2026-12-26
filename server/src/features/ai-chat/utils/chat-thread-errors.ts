/** The code that the database function raises for another revision. */
export const REVISION_CONFLICT_CODE = "PT409";

export class ChatThreadConflictError extends Error {
  readonly httpStatus = 409;
  readonly errorCode = REVISION_CONFLICT_CODE;

  constructor(message: string) {
    super(message);
    this.name = "ChatThreadConflictError";
  }
}

export class InvalidChatThreadError extends Error {
  readonly httpStatus = 400;

  constructor(message: string) {
    super(message);
    this.name = "InvalidChatThreadError";
  }
}
