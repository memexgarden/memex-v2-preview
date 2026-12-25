import { X_PROFILE_NOT_LINKED_ERROR_CODE } from "@app/common/features/users/handlers/types";

/** The client then opens the window that links X. */
export class XProfileNotLinkedError extends Error {
  readonly errorCode = X_PROFILE_NOT_LINKED_ERROR_CODE;
  readonly httpStatus = 409;

  constructor() {
    // Extensions without the error code look for this text.
    super("Missing linked X profile metadata");
    this.name = "XProfileNotLinkedError";
  }
}
