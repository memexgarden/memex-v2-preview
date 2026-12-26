import type { SharedInviteErrorCode } from "@app/common/features/sharing/types";

const REFUSALS: Record<SharedInviteErrorCode, string> = {
  SHARED_INVITE_KEY_REQUIRED: "Shared invite key is required.",
  SHARED_INVITE_NOT_FOUND:
    "Shared invite not found. This link may be invalid, expired, or has been revoked.",
  SHARED_INVITE_ALREADY_CLAIMED:
    "Another account already accepted this invite. Ask the sender for a new one.",
  // A guest account sees this too. It has no address.
  SHARED_INVITE_FOR_OTHER_EMAIL:
    "This invite only opens for the email address it was sent to. Sign in with that address.",
};

export function classifySharedInviteError(error: unknown): {
  message: string;
  isExpectedClientError: boolean;
} {
  const errorCode =
    error != null && typeof error === "object"
      ? (error as { errorCode?: unknown }).errorCode
      : undefined;
  const refusal = Object.entries(REFUSALS).find(([code]) => code === errorCode);
  return refusal
    ? { message: refusal[1], isExpectedClientError: true }
    : {
        message: "This shared invite could not be opened.",
        isExpectedClientError: false,
      };
}
