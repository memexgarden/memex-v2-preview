import { X_SYNC_OAUTH_SCOPES } from "@app/common/features/x-sync/types";
import type { OAuthProviderId } from "@app/common/features/auth/services/types";

const GOOGLE_SIGN_IN_SCOPES = ["openid", "email", "profile"];

export function getOAuthScopesForProvider(
  providerId: OAuthProviderId,
): string | undefined {
  if (providerId !== "google") {
    return undefined;
  }

  return GOOGLE_SIGN_IN_SCOPES.join(" ");
}

export function getXSyncOAuthScopes(): string {
  return X_SYNC_OAUTH_SCOPES;
}
