import type {
  AuthSessionPayload,
  OAuthProviderId,
} from "@app/common/features/auth/services/types";
import type { MobileOAuthBridgeResult } from "@app/common/features/auth/types";
import { OAuthTwoFactorRequired } from "@app/common/features/core/utils/instance/oauth-callback";
type AuthResult = {
  isNewUser?: boolean;
};
type AuthBackgroundLogic = {
  completeOAuthFromCallbackUrl(
    callbackUrl: string,
    provider?: OAuthProviderId,
  ): Promise<AuthResult>;
  loginWithToken(session: AuthSessionPayload): Promise<AuthResult>;
};
export async function resolveMobileOAuthResult(params: {
  detail: MobileOAuthBridgeResult;
  auth: AuthBackgroundLogic;
}): Promise<AuthResult> {
  if (params.detail.challenge) {
    throw new OAuthTwoFactorRequired(params.detail.challenge);
  }
  if (params.detail.error) {
    throw new Error(params.detail.error);
  }
  if (params.detail.session) {
    return params.auth.loginWithToken(params.detail.session);
  }
  if (params.detail.callbackUrl) {
    return params.auth.completeOAuthFromCallbackUrl(
      params.detail.callbackUrl,
      params.detail.provider,
    );
  }
  throw new Error("Mobile OAuth completed without a callback URL or session");
}
