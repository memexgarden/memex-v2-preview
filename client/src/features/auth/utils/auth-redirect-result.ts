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
  return {
    isRecoveryMode: urlParams.get("mode") === "recovery",
    error:
      urlParams.get("error_description") ||
      urlParams.get("error") ||
      hashParams.get("error_description") ||
      hashParams.get("error"),
  };
}
