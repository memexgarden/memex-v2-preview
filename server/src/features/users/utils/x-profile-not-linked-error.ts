import { X_PROFILE_NOT_LINKED_ERROR_CODE } from "@app/common/features/users/handlers/types";

/** The client then opens the window that links X. */
export class XProfileNotLinkedError extends Error {
  readonly errorCode = X_PROFILE_NOT_LINKED_ERROR_CODE;
  readonly httpStatus = 409;

  constructor() {
    // Old extensions open the window for "Missing linked X profile metadata",
    // but do not name their account. The window could then link X to another one.
    super(
      "X is not linked to this account yet. Reload the page or update the Memex extension, then try again.",
    );
    this.name = "XProfileNotLinkedError";
  }
}
