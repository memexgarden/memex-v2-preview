export function isExpectedLoggedOutLoadError(error: unknown): boolean {
  if (!(error instanceof Error) || error.name === "AbortError") {
    return false;
  }

  return (
    error.message.includes("User is not authenticated") ||
    error.message.includes("Authentication required") ||
    error.message.includes("User ID is required")
  );
}
