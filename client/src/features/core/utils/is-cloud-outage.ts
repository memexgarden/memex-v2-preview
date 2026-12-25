import { getFailedStatus } from "./is-rejected-cloud-request";

export function isCloudFunctionReachabilityError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const errorObj = error as {
    message?: unknown;
    error?: unknown;
    details?: unknown;
    name?: unknown;
    code?: unknown;
  };
  const details = [
    errorObj.message,
    errorObj.error,
    errorObj.details,
    errorObj.name,
    errorObj.code,
  ]
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .toLowerCase();

  return (
    details.includes("failed to send a request to the edge function") ||
    details.includes("network request failed") ||
    details.includes("failed to fetch") ||
    details.includes("load failed") ||
    details.includes("timed out") ||
    details.includes("timeout") ||
    details.includes("offline") ||
    details.includes("internet connection") ||
    details.includes("network connection") ||
    details.includes("nsurlerrordomain") ||
    details.includes("econnreset") ||
    details.includes("econnaborted") ||
    details.includes("enotfound")
  );
}

// The server also answers 500 to a request that can never work.
export function isCloudOutageStatus(status: number): boolean {
  return status >= 502 || [401, 408, 425, 429].includes(status);
}

/** The server was not reached or could not work. A later repeat can succeed. */
export function isCloudOutage(error: unknown): boolean {
  const status = getFailedStatus(error);
  return status === undefined
    ? isCloudFunctionReachabilityError(error)
    : isCloudOutageStatus(status);
}
