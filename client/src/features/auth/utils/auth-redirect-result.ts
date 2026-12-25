import { formatAuthError } from "./auth-form-errors";

/** Reads the recovery mode and the error that a sign-in redirect left in the page address. */
export function readAuthRedirectResult(): {
  isRecoveryMode: boolean;
  error: string | null;
} {
  if (typeof window === "undefined") {
    return { isRecoveryMode: false, error: null };
  }
  const urlParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.substring(1));
  const error =
    urlParams.get("error_description") ||
    urlParams.get("error") ||
    hashParams.get("error_description") ||
    hashParams.get("error");
  return {
    isRecoveryMode: urlParams.get("mode") === "recovery",
    error:
      error && !/auth session missing/i.test(error)
        ? decodeRedirectError(error)
        : null,
  };
}

function decodeRedirectError(error: string): string {
  try {
    return decodeURIComponent(error);
  } catch (decodingError) {
    return formatAuthError(decodingError);
  }
}
