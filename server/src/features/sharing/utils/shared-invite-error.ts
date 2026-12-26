import type { SharedInviteErrorCode } from "@app/common/features/sharing/types";

// Old extensions show these texts to the person.
const REFUSALS: Record<
  SharedInviteErrorCode,
  { httpStatus: number; message: string }
> = {
  SHARED_INVITE_KEY_REQUIRED: {
    httpStatus: 400,
    message: "Shared invite key is required",
  },
  SHARED_INVITE_NOT_FOUND: {
    httpStatus: 404,
    message: "Shared invite not found",
  },
  SHARED_INVITE_ALREADY_CLAIMED: {
    httpStatus: 409,
    message: "This shared invite has already been claimed",
  },
  SHARED_INVITE_FOR_OTHER_EMAIL: {
    httpStatus: 403,
    message:
      "This shared invite does not match the authenticated email address",
  },
};

/** A refused invite, which is no fault of the server. */
export class SharedInviteError extends Error {
  readonly httpStatus: number;

  constructor(readonly errorCode: SharedInviteErrorCode) {
    const { httpStatus, message } = REFUSALS[errorCode];
    super(message);
    this.httpStatus = httpStatus;
  }
}
