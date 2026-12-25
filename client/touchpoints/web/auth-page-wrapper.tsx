import { lazy, type ComponentProps, type ComponentType, type FC } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { parseConnectInstanceSearch } from "@app/common/features/core/utils/instance/memex-services-contracts";
import { useFrontendApp } from "@/features/core/ui/frontend-app-context";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { MessagePanel } from "@/features/core/ui/registry/message-panel/message-panel";
import { FullPageLoadingFallback } from "@/features/auth/ui/full-page-loading";
import {
  extractTwitterPreviewHandleFromPostAuthPath,
  buildPostAuthFallbackPath,
  getPostAuthPath,
} from "@/features/auth/utils/post-auth-path";
import { MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM } from "@app/common/features/auth/types";
import { EXTENSION_ONBOARDING_QUERY_PARAM } from "@app/common/features/core/utils/onboarding/extension-onboarding-progress";
import {
  getOAuthAuthorizeRouteState,
  OAuthConnectorConsent,
  OAuthConnectorRequestError,
} from "@/features/auth/ui/oauth-connector-consent";
import {
  ConnectInstanceFrame,
  ConnectInstanceInvalidLink,
} from "@/features/auth/ui/connect-instance-consent";
import { ConnectInstanceConsent } from "@/features/app-runtime/ui/connect-instance-consent";
import {
  buildObsidianProtocolCallbackUrl,
  isObsidianAuthFlow,
  isObsidianHostedDashboard,
  OBSIDIAN_SIGN_IN_QUERY_PARAM,
} from "@/features/obsidian/utils/sidebar-iframe-bridge";
import {
  buildLandingDemoQuestionnairePath,
  getLandingDemoConversionExpectedUserId,
  isLandingDemoSignupConversionSearch,
  setLandingDemoConversionUserId,
} from "@/features/demo-mode/utils/config";
import { OAuthRelayService } from "@/features/auth/services/oauth-relay-service";
import { SignInLinkService } from "@/features/auth/services/sign-in-link-service";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import {
  AuthPageRouteLogic,
  isCompletingAuth,
  type AuthPageRouteHandoffs,
  type AuthPageRouteLogicInputs,
} from "@/features/auth/ui/auth-page-route-logic";
import { isDashboardRootTarget } from "@/features/dashboard/utils/is-forced-mobile-dashboard";
import { websiteSessionBackground } from "./website-session";

const AuthPage = lazy(() => import("@/features/app-runtime/ui/auth-page"));
const oauthRelayService = new OAuthRelayService({
  fetch: globalThis.fetch.bind(globalThis),
});
const signInLinkService = new SignInLinkService();
const authPageRouteHandoffs: AuthPageRouteHandoffs = {
  buildObsidianCallbackUrl: ({ accessToken, refreshToken, search }) =>
    buildObsidianProtocolCallbackUrl({
      accessToken,
      refreshToken,
      signInId: new URLSearchParams(search).get(OBSIDIAN_SIGN_IN_QUERY_PARAM),
    }),
  landingDemoConversion: {
    getExpectedUserId: getLandingDemoConversionExpectedUserId,
    clear: () => setLandingDemoConversionUserId(null),
  },
  prepareNavigation: (target) => {
    if (typeof window !== "undefined" && isDashboardRootTarget(target)) {
      websiteSessionBackground.markDashboardAuthRedirectPending();
    }
  },
};
function getPreservedMobileSearch(search: string): string {
  const currentParams = new URLSearchParams(search);
  const preservedParams = new URLSearchParams();
  for (const key of [
    "mobilePreview",
    "mobilePlatform",
    MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM,
  ]) {
    const value = currentParams.get(key);
    if (value != null) {
      preservedParams.set(key, value);
    }
  }
  const queryString = preservedParams.toString();
  return queryString.length > 0 ? `?${queryString}` : "";
}
export const AuthPageWrapper: FC<{
  context: OptionsContextType;
  setBlockingLoaderVisible?: unknown;
  AuthComponent?: ComponentType<ComponentProps<typeof AuthPage>>;
  OAuthAuthorizeComponent?: typeof OAuthConnectorConsent;
  authTitle?: string;
  oauthRedirectTo?: string;
}> = ({
  context,
  AuthComponent = AuthPage,
  OAuthAuthorizeComponent = OAuthConnectorConsent,
  authTitle,
  oauthRedirectTo,
}) => {
  const { connectInstanceApproval } = useFrontendApp().api;
  const { globalLogic } = useUIContext();
  const globalState = useLogicState(globalLogic);
  const hasUser = Boolean(globalState.user);
  const location = useLocation();
  const navigate = useNavigate();
  const isLandingDemoSignupConversion = (() =>
    isLandingDemoSignupConversionSearch(location.search))();
  const preservedMobileSearch = (() =>
    getPreservedMobileSearch(location.search))();
  const onboardingPath = (() => {
    if (isLandingDemoSignupConversion) {
      return buildLandingDemoQuestionnairePath();
    }
    const onboardingParams = new URLSearchParams(preservedMobileSearch);
    if (
      new URLSearchParams(location.search).get(
        EXTENSION_ONBOARDING_QUERY_PARAM,
      ) === "1"
    ) {
      onboardingParams.set(EXTENSION_ONBOARDING_QUERY_PARAM, "1");
    }
    const onboardingSearch = onboardingParams.toString();
    return `/get-started${onboardingSearch ? `?${onboardingSearch}` : ""}`;
  })();
  const oauthAuthorizeRouteState = (() =>
    getOAuthAuthorizeRouteState(location.search))();
  const postAuthTarget = (() =>
    getPostAuthPath({
      search: location.search,
      locationState: location.state as {
        from?: {
          pathname?: string;
          search?: string;
        };
      } | null,
      fallbackPath: isObsidianHostedDashboard(location.search)
        ? buildPostAuthFallbackPath(location.search)
        : `/dashboard${preservedMobileSearch}`,
    }))();
  const previewTwitterHandle = (() =>
    extractTwitterPreviewHandleFromPostAuthPath(postAuthTarget))();
  const isAuthRelay = (() => {
    const isAuthModeFromSearch =
      new URLSearchParams(location.search).get("mode") === "auth";
    const fromSearch =
      (
        location.state as
          | {
              from?: {
                search?: string;
              };
            }
          | undefined
      )?.from?.search ?? "";
    const isAuthModeFromState =
      new URLSearchParams(fromSearch).get("mode") === "auth";
    return isAuthModeFromSearch || isAuthModeFromState;
  })();
  const connectInstanceRequest = parseConnectInstanceSearch(location.search);
  const isOAuthAuthorizeFlow =
    oauthAuthorizeRouteState.type !== "inactive" ||
    connectInstanceRequest !== null;
  const isObsidianBrowserAuthFlow = (() =>
    isObsidianAuthFlow(location.search))();
  const dashboardPostAuthTarget = (() =>
    isObsidianHostedDashboard(location.search)
      ? buildPostAuthFallbackPath(location.search)
      : `/dashboard${preservedMobileSearch}`)();
  const authPageRouteInputs: AuthPageRouteLogicInputs = {
    auth: context.bgModules.auth,
    globalLogic,
    navigate,
    search: location.search,
    postAuthTarget,
    onboardingPath,
    dashboardPostAuthTarget,
    previewTwitterHandle,
    isAuthRelay,
    isOAuthAuthorizeFlow,
    isObsidianBrowserAuthFlow,
    isLandingDemoSignupConversion,
  };
  const { logic: authPageRouteLogic, state: authPageRouteState } = useLogic({
    LogicClass: AuthPageRouteLogic,
    deps: {
      bgModules: context.bgModules,
      services: { signInLink: signInLinkService },
      handoffs: authPageRouteHandoffs,
    },
    inputs: authPageRouteInputs,
  });
  if (isCompletingAuth(authPageRouteState)) {
    return <FullPageLoadingFallback />;
  }
  if (oauthAuthorizeRouteState.type === "invalid") {
    return (
      <OAuthConnectorRequestError message={oauthAuthorizeRouteState.error} />
    );
  }
  if (oauthAuthorizeRouteState.type === "active" && hasUser) {
    return (
      <OAuthAuthorizeComponent
        context={context}
        config={oauthAuthorizeRouteState.config}
        oauthRelayService={oauthRelayService}
      />
    );
  }
  if (connectInstanceRequest === "invalid") {
    return <ConnectInstanceInvalidLink />;
  }
  if (connectInstanceRequest && hasUser && connectInstanceApproval) {
    return (
      <ConnectInstanceFrame request={connectInstanceRequest}>
        <ConnectInstanceConsent
          context={context}
          request={connectInstanceRequest}
          email={globalState.user?.email ?? ""}
          connectInstanceApproval={connectInstanceApproval}
        />
      </ConnectInstanceFrame>
    );
  }
  if (isAuthRelay && hasUser) {
    if (location.state?.isSignedInTab) {
      return (
        <main className="flex min-h-dvh items-center justify-center p-4">
          <MessagePanel
            title="You are signed in to Memex"
            subtitle="You can close this tab."
          />
        </main>
      );
    }
    return <FullPageLoadingFallback label="Signing you in to Memex…" />;
  }
  const authPage = (
    <AuthComponent
      {...context}
      title={authTitle}
      oauthRedirectTo={oauthRedirectTo}
      connectInstanceApproval={
        connectInstanceRequest
          ? (connectInstanceApproval ?? undefined)
          : undefined
      }
      skipTutorialRedirect={
        isAuthRelay || isOAuthAuthorizeFlow || isObsidianBrowserAuthFlow
      }
      disableSuccessState={true}
      onSuccess={(params) => {
        void authPageRouteLogic.handleAuthSuccess(params);
      }}
    />
  );
  return connectInstanceRequest ? (
    <ConnectInstanceFrame request={connectInstanceRequest}>
      {authPage}
    </ConnectInstanceFrame>
  ) : (
    authPage
  );
};
