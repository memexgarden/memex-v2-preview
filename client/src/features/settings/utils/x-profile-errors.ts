import { X_PROFILE_NOT_LINKED_ERROR_CODE } from "@app/common/features/users/handlers/types";

const MANUAL_LINKING_DISABLED_MESSAGE =
  "X account linking is disabled on this Memex server. Enable manual account linking on the active server, then try again.";
export function getProfileFromXErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.toLowerCase().includes("manual linking is disabled")) {
    return MANUAL_LINKING_DISABLED_MESSAGE;
  }
  return error instanceof Error
    ? error.message
    : "Failed to fetch profile from X";
}
/** The account has no linked X profile. Older self-hosted servers send only the text. */
export function isMissingLinkedXProfileMetadataError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (("errorCode" in error &&
      error.errorCode === X_PROFILE_NOT_LINKED_ERROR_CODE) ||
      error.message.toLowerCase().includes("missing linked x profile metadata"))
  );
}
