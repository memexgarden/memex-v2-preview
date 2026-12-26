import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { DemoModeConfig } from "@app/common/features/demo-mode/types";
import { SignedInCookieStorage } from "@/features/auth/storage/signed-in-cookie-storage";
import { storeOAuthRelayProviderToken } from "@/features/auth/utils/oauth-relay-provider-token";
import type { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-global-ui-logic";
import { isObsidianHostedDashboard } from "@/features/obsidian/utils/hosted-dashboard";
import type { setupBackgroundModules } from "@/features/core/live/background-worker/modules";
import type { setupBackgroundServices } from "@/features/core/live/services/background";
import {
  timeDashboardLoad,
  timeDashboardLoadEffect,
} from "@/features/core/utils/dashboard-load-benchmark";
import { initializeModules } from "./initialize-web-modules";
import { isMobileDashboardWebView } from "./mobile-dashboard-offline-cache";

type WebPlatformBgServices = ReturnType<typeof setupBackgroundServices>;
type WebPlatformBgModules = ReturnType<typeof setupBackgroundModules>;

interface ExchangedProviderTokens {
  providerToken?: string | null;
  providerRefreshToken?: string | null;
}

const attempt = <Value>(run: () => Promise<Value>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/** Without a session, the page goes on and shows the sign-in form. */
export function exchangeOAuthCodeFromUrl(params: {
  bgServices: Pick<WebPlatformBgServices, "auth" | "errorHandling">;
  queryParams: URLSearchParams;
  oauthCode: string;
}): Promise<ExchangedProviderTokens> {
  const { bgServices, queryParams, oauthCode } = params;
  return runBoundaryEffect(
    Effect.gen(function* () {
      const session = yield* attempt(() =>
        timeDashboardLoad("auth:exchange-code-for-session", () =>
          bgServices.auth.exchangeOAuthCodeForSession(oauthCode),
        ),
      );
      return yield* Effect.try({
        try: (): ExchangedProviderTokens => {
          storeOAuthRelayProviderToken({
            requestId: queryParams.get("requestId"),
            providerToken: session.providerToken,
            providerRefreshToken: session.providerRefreshToken,
          });
          removeAuthParamsFromUrl();
          return {
            providerToken: session.providerToken,
            providerRefreshToken: session.providerRefreshToken,
          };
        },
        catch: (error) => error,
      });
    }).pipe(
      Effect.catch((error) =>
        Effect.sync((): ExchangedProviderTokens => {
          console.error("[Auth] OAuth code exchange failed:", error);
          bgServices.errorHandling.captureError(error, {
            context: "web-platform-setup:oauth-code-exchange",
            errorClass: "yellow",
          });
          return {};
        }),
      ),
    ),
  );
}

function removeAuthParamsFromUrl(): void {
  const authKeys = new Set([
    "code",
    "state",
    "error",
    "error_code",
    "error_description",
  ]);
  const cleaned = new URLSearchParams(window.location.search);
  Array.from(cleaned.keys()).forEach((key) => {
    if (authKeys.has(key)) {
      cleaned.delete(key);
    }
  });
  const nextSearch = cleaned.toString();
  const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
  window.history.replaceState(window.history.state, "", nextUrl);
}

export function initializeWebPlatformAuthAndModules(params: {
  bgServices: Pick<WebPlatformBgServices, "auth" | "errorHandling">;
  modules: WebPlatformBgModules;
  globalLogic: Pick<OptionsScriptGlobalUILogic, "whenDeferredBootReleased">;
  restoreInitialAuthSession: () => Promise<void>;
  shouldDeferBootBundleUntilSearchSettled: boolean;
  /** The page already shows, so a failed start is reported, not thrown. */
  isPageShown: boolean;
  demoMode: DemoModeConfig | null;
  anonymousLandingDemo: boolean;
  initialLocationSearch: string;
}): Promise<void> {
  const {
    bgServices,
    modules,
    globalLogic,
    restoreInitialAuthSession,
    shouldDeferBootBundleUntilSearchSettled,
    isPageShown,
    demoMode,
    anonymousLandingDemo,
    initialLocationSearch,
  } = params;
  const reportError = (error: unknown, context: string): void => {
    console.error("Web platform bootstrap failed", { context, error });
    bgServices.errorHandling.captureError(error, {
      context,
      errorClass: "red",
    });
  };
  const startModules = (phase: string, uid: string | null) =>
    initializeModules(modules, uid, reportError).pipe(
      timeDashboardLoadEffect(
        `background-modules:${phase}:${uid ?? "anonymous"}`,
      ),
    );
  const reportFailedStart = Effect.catch((error: unknown) =>
    Effect.sync(() => reportError(error, "web-platform-setup:start-modules")),
  );

  return runBoundaryEffect(
    Effect.gen(function* () {
      if (shouldDeferBootBundleUntilSearchSettled) {
        // Validate the stored session against the auth server only after
        // the initial dashboard search settles so it does not compete with
        // first-results requests. Local getCurrentUser() still reads and
        // refreshes an expired token immediately.
        void globalLogic
          .whenDeferredBootReleased()
          .then(() => restoreInitialAuthSession());
      } else {
        yield* attempt(restoreInitialAuthSession);
      }

      // Explicitly trigger initial initialization just in case
      // onAuthStateChanged is delayed.
      const initialUser = yield* attempt(() =>
        timeDashboardLoad("auth:get-current-user", () =>
          bgServices.auth.getCurrentUser(),
        ),
      ).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            console.error(
              "Failed to read current auth user during web bootstrap",
              error,
            );
            return null;
          }),
        ),
      );
      const initialUserId = initialUser?.uid ?? null;
      const started = startModules("initialize", initialUserId);
      yield* isPageShown ? started.pipe(reportFailedStart) : started;

      const signedInCookie =
        !import.meta.env.VITE_IS_WEB_APP ||
        demoMode ||
        anonymousLandingDemo ||
        isMobileDashboardWebView() ||
        isObsidianHostedDashboard(initialLocationSearch)
          ? null
          : new SignedInCookieStorage({ document });
      let lastObservedUserId = initialUserId;
      bgServices.auth.onAuthStateChanged((user) => {
        try {
          signedInCookie?.setSignedIn(user != null && !user.isAnonymous);
        } catch (error) {
          bgServices.errorHandling.captureError(error, {
            context: "web-platform-setup:signed-in-cookie",
            errorClass: "yellow",
          });
        }
        const nextUserId = user?.uid ?? null;

        if (nextUserId === lastObservedUserId) {
          return;
        }

        lastObservedUserId = nextUserId;
        void runBoundaryEffect(
          startModules("reinitialize", nextUserId).pipe(reportFailedStart),
        );
      });
    }),
  );
}
