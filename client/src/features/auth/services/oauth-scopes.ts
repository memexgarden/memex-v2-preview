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
