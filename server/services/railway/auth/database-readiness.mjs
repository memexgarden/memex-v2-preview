import { setTimeout as delay } from "node:timers/promises";

const TRANSIENT_STARTUP_ERROR_CODES = new Set([
  "57P01", // admin_shutdown
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now (starting up / recovery mode)
  "08000", // connection_exception
  "08001", // sqlclient_unable_to_establish_sqlconnection
  "08003", // connection_does_not_exist
  "08006", // connection_failure
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
  "ENOTFOUND",
  "EHOSTUNREACH",
]);

const TRANSIENT_STARTUP_MESSAGES = new Set([
  "Connection terminated unexpectedly",
  "timeout exceeded when trying to connect",
]);

export function formatDatabaseError(error) {
  const name = error instanceof Error ? error.name : "UnknownError";
  const code =
    error && typeof error === "object" && typeof error.code === "string"
      ? error.code
      : null;
  return code ? `${name} (${code})` : name;
}

function isTransientDatabaseStartupError(error) {
  if (!error || typeof error !== "object") return false;
  if (
    typeof error.code === "string" &&
    TRANSIENT_STARTUP_ERROR_CODES.has(error.code)
  )
    return true;
  if (
    typeof error.message === "string" &&
    TRANSIENT_STARTUP_MESSAGES.has(error.message)
  )
    return true;
  return "cause" in error
    ? isTransientDatabaseStartupError(error.cause)
    : false;
}

export async function retryStartupDatabaseStep(label, operation, deadlineMs) {
  let waitMs = 1000;
  for (;;) {
    try {
      return await operation();
    } catch (error) {
      const remainingMs = deadlineMs - Date.now();
      if (!isTransientDatabaseStartupError(error) || remainingMs <= 0)
        throw error;
      const sleepMs = Math.min(waitMs, remainingMs);
      console.warn(
        `Memex Auth waiting for database during ${label} (${formatDatabaseError(error)}); retrying in ${sleepMs}ms`,
      );
      await delay(sleepMs);
      waitMs = Math.min(waitMs * 2, 5000);
    }
  }
}
