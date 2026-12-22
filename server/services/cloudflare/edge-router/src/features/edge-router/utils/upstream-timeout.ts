export const isUpstreamTimeoutError = (error: unknown): boolean => {
  if (typeof error === "object" && error !== null && "name" in error) {
    return error.name === "TimeoutError" || error.name === "AbortError";
  }
  return false;
};
