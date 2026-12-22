import type { AiRuntimeConnectionCredential } from "../../provider-state/types";
import { subscriptionCredentialExpiresAt } from "../../provider-state/utils/native-home-bundle";

/** Whether a stored subscription credential is due for a token refresh. */
export function needsSubscriptionRefresh(
  stored: AiRuntimeConnectionCredential,
  options: { leadMs: number; keepAliveAfterMs?: number; force: boolean },
): boolean {
  if (stored.connection.authMode !== "subscription") return false;
  const provider = stored.connection.provider;
  if (provider !== "claude" && provider !== "codex") return false;
  if (options.force) return true;
  if (options.keepAliveAfterMs !== undefined) {
    const persistedAt = stored.credentialPersistedAt
      ? Date.parse(stored.credentialPersistedAt)
      : NaN;
    if (
      !Number.isFinite(persistedAt) ||
      persistedAt <= Date.now() - options.keepAliveAfterMs
    )
      return true;
  }
  const expiresAt = subscriptionCredentialExpiresAt(
    provider,
    stored.credential,
  );
  if (provider === "claude") {
    return expiresAt === undefined || expiresAt <= Date.now() + options.leadMs;
  }
  return expiresAt !== undefined && expiresAt <= Date.now() + options.leadMs;
}
