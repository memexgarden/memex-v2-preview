import { NativeLogicProvider } from "~/features/core/logic/native-logic-context";
import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { DiagnosticLoggerService } from "@/features/error-handling/services/diagnostic-logger-service";
import { Suspense, use } from "react";

import { Platform } from "react-native";
import * as ExpoLinking from "expo-linking";
import {
  getShareExtensionKey,
  ShareIntentModule,
  ShareIntentProvider,
} from "expo-share-intent";
import * as SplashScreen from "expo-splash-screen";
import { AppProvider } from "~/features/global-ui-state/ui";
import {
  setupDependenciesForInstance,
  setupDependenciesForInstanceSync,
} from "~/features/core/live/setup-dependencies";
import type { MobileInstanceBoot } from "~/features/core/types";
import { NativeTheme } from "~/features/ui-theme/ui/native-theme";
import { MOBILE_SHARE_INTENT_PROVIDER_OPTIONS } from "~/features/welcome/ui/mobile-share-intent";
import { WelcomeScreen } from "~/features/welcome/ui";
import {
  MobileAppLinkProvider,
  useHasResolvedInitialAppLink,
} from "~/features/welcome/ui/mobile-app-link-context";
import { NativeAppLinkService } from "~/features/welcome/services/native-app-link-service";
import {
  SavedPageHost,
  SavedPageRenderer,
} from "~/features/welcome/ui/components/saved-page";
import { MobileAppUpdateShell } from "~/features/mobile-app-update/ui/mobile-app-update-shell";
import { MobileInstanceRecovery } from "~/features/core/ui/instance-recovery";

void SplashScreen.preventAutoHideAsync().catch(() => {});
const withLogger = (boot: MobileInstanceBoot) => {
  const { errorHandling } =
    boot.status === "ready" ? boot.dependencies.services : boot.services;
  return {
    boot,
    logger: new DiagnosticLoggerService({
      consoleLogger: new ConsoleLoggerService({ minLevel: "debug" }),
      captureError: (error, options) =>
        errorHandling.captureError(error, options),
      captureMessage: (message) => errorHandling.captureMessage(message),
    }),
  };
};
const syncDependencies = setupDependenciesForInstanceSync();
// Repeat launches on the hosted instance skip the Suspense round trip.
const initialInstance = syncDependencies
  ? withLogger({ status: "ready", dependencies: syncDependencies })
  : setupDependenciesForInstance().then(withLogger);
const appLinks = new NativeAppLinkService({
  platform: Platform.OS,
  linking: ExpoLinking,
  shareIntentModule: ShareIntentModule,
  shareExtensionKey: getShareExtensionKey({ scheme: "memex" }),
});

function AppNavigator() {
  const hasResolvedInitialAppLink = useHasResolvedInitialAppLink();
  return (
    <MobileAppUpdateShell
      renderContent={({ isMobileShellReady, markInitialScreenReady }) => (
        <>
          {isMobileShellReady && hasResolvedInitialAppLink ? (
            <WelcomeScreen
              onInitialPresentationReady={markInitialScreenReady}
            />
          ) : null}
          {/* Prepare the confirmation while the mobile shell initializes. */}
          <SavedPageRenderer />
        </>
      )}
    />
  );
}

function MobileInstanceApp() {
  const { boot, logger } =
    initialInstance instanceof Promise ? use(initialInstance) : initialInstance;
  if (boot.status === "failed") {
    return <MobileInstanceRecovery failure={boot} logger={logger} />;
  }
  const { dependencies } = boot;
  return (
    <NativeLogicProvider logger={logger}>
      <ShareIntentProvider options={MOBILE_SHARE_INTENT_PROVIDER_OPTIONS}>
        <AppProvider dependencies={dependencies}>
          <MobileAppLinkProvider
            appLinks={appLinks}
            errorHandling={dependencies.services.errorHandling}
          >
            <NativeTheme>
              <SavedPageHost>
                <AppNavigator />
              </SavedPageHost>
            </NativeTheme>
          </MobileAppLinkProvider>
        </AppProvider>
      </ShareIntentProvider>
    </NativeLogicProvider>
  );
}

export default function App() {
  return (
    <Suspense fallback={null}>
      <MobileInstanceApp />
    </Suspense>
  );
}
