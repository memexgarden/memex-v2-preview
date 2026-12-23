import type { AuthUser } from "@app/common/features/auth/services/types";

const RECENT_SIGNUP_INFERENCE_WINDOW_MS = 60_000;

export function isRecentlyCreatedAuthUser(user: AuthUser): boolean {
  if (!user.created_at) {
    return false;
  }

  const creationTime = new Date(user.created_at).getTime();
  return (
    Number.isFinite(creationTime) &&
    Date.now() - creationTime < RECENT_SIGNUP_INFERENCE_WINDOW_MS
  );
}
