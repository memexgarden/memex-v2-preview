import type { AuthUser } from "@app/common/features/auth/services/types";
import { isDemoUserId } from "@app/common/features/demo-mode/types";

const RECENT_SIGNUP_INFERENCE_WINDOW_MS = 60_000;

export function getClientTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    return null;
  }
}

export function isRecentlyCreatedAuthUser(authUser: AuthUser): boolean {
  if (!authUser.created_at) {
    return false;
  }
  const creationTime = new Date(authUser.created_at).getTime();
  return (
    Number.isFinite(creationTime) &&
    Date.now() - creationTime < RECENT_SIGNUP_INFERENCE_WINDOW_MS
  );
}

/** Whether this browser's sign-in link can hold the account's session. */
export function isLinkableAuthUser(user: AuthUser): boolean {
  return !user.isAnonymous && !isDemoUserId(user.uid);
}

export function isWebAuthCallbackRoute(isWebApp: boolean): boolean {
  if (!isWebApp || typeof window === "undefined") {
    return false;
  }
  return /^\/auth\/?$/.test(window.location.pathname);
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  if (!error || typeof error !== "object") {
    return "";
  }
  const message = (
    error as {
      message?: unknown;
    }
  ).message;
  return typeof message === "string" ? message : "";
}

/** Whether the session belongs to an account that no longer exists. */
export function isDeletedAccountError(error: unknown): boolean {
  const normalizedMessage = getErrorMessage(error).toLowerCase();
  return (
    normalizedMessage.includes("user not found") &&
    (normalizedMessage.includes("initialize-user") ||
      normalizedMessage.includes("failed to get user"))
  );
}
