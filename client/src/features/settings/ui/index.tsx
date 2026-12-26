import type { SettingsComponentHandle } from "../types";
export type { SettingsComponentHandle } from "../types";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { ToastPrimitive } from "@/features/core/ui/coss/toast";
import {
  useOverlay,
  OverlayEnvironment,
} from "@/features/core/ui/components/overlay";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import {
  createFeatureFlagAccessContext,
  getVisibleFeatureFlagStates,
  isFeatureFlagAdmin,
  isFeatureFlagEnabled,
} from "@app/common/features/core/utils/settings/feature-flag-access";
import {
  KINDLE_IMPORT_FEATURE_FLAG_ID,
  X_SYNC_FEATURE_FLAG_ID,
} from "@app/common/features/feature-flags/types";
import { isNativePhoneApp } from "@/features/core/utils/device-info";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import {
  forwardRef,
  lazy,
  Suspense,
  useId,
  useImperativeHandle,
  useLayoutEffect,
} from "react";
import {
  lazyCreditPrices,
  lazySelfHostingAdminPage,
} from "@/features/core/live/ui/lazy-app-ui-modules";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { SettingsLogic, SettingsLogicDependencies } from "./logic";
import { getVisibleSettingsNavGroups, type SettingsPageId } from "./navigation";
import { AppearancePage } from "./pages/appearance";
import { getSettingsSearchItems, searchSettings } from "./search";
import { SettingsShell } from "./shell";
import { SettingsViewLogic } from "./settings-view-logic";
import { getMemexWebRuntimeConfig } from "@/features/core/utils/api-url";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";
import {
  Alert,
  AlertAction,
  AlertDescription,
} from "@/features/core/ui/coss/alert";
import { Button } from "@/features/core/ui/coss/button";
import { CircleXIcon, XIcon } from "@/features/icons/ui";
import { hasSettingsLoadFailed } from "../utils/settings-load-state";

const loadShortcutsPage = () =>
  import("./pages/shortcuts").then((module) => ({
    default: module.ShortcutsPage,
  }));
const loadInPagePage = () =>
  import("./pages/in-page").then((module) => ({
    default: module.InPagePage,
  }));
const loadAiPage = () =>
  import("./pages/ai").then((module) => ({ default: module.AiPage }));
const loadMcpPage = () =>
  import("./pages/mcp").then((module) => ({ default: module.McpPage }));
const loadIntegrationsPage = () =>
  import("./pages/integrations").then((module) => ({
    default: module.IntegrationsPage,
  }));
const loadAccountPage = () =>
  import("./pages/account").then((module) => ({
    default: module.AccountPage,
  }));
const loadBillingPage = () =>
  // The page shows the credit prices, so both load together.
  Promise.all([import("./pages/billing"), lazyCreditPrices.load()]).then(
    ([module]) => ({ default: module.BillingPage }),
  );
const loadActivityPage = () =>
  import("./pages/activity").then((module) => ({
    default: module.ActivityPage,
  }));
const loadLabsPage = () =>
  import("./pages/labs").then((module) => ({ default: module.LabsPage }));

const ShortcutsPage = lazy(loadShortcutsPage);
const InPagePage = lazy(loadInPagePage);
const AiPage = lazy(loadAiPage);
const McpPage = lazy(loadMcpPage);
const IntegrationsPage = lazy(loadIntegrationsPage);
const AccountPage = lazy(loadAccountPage);
const BillingPage = lazy(loadBillingPage);
const ActivityPage = lazy(loadActivityPage);
const LabsPage = lazy(loadLabsPage);

const SETTINGS_PAGE_PRELOADERS: Partial<
  Record<SettingsPageId, () => Promise<unknown>>
> = {
  shortcuts: loadShortcutsPage,
  "in-page": loadInPagePage,
  ai: loadAiPage,
  mcp: loadMcpPage,
  integrations: loadIntegrationsPage,
  account: loadAccountPage,
  billing: loadBillingPage,
  activity: loadActivityPage,
  labs: loadLabsPage,
  admin: lazySelfHostingAdminPage.load,
};

function preloadSettingsPage(page: SettingsPageId): void {
  const loader = SETTINGS_PAGE_PRELOADERS[page];
  if (loader) {
    void loader().catch(() => undefined);
  }
}

function SettingsPageLoadingFallback() {
  return (
    <div className="flex items-center justify-center py-8">
      <Spinner role="status" aria-label="Loading" />
    </div>
  );
}

export interface SettingsComponentProps extends Omit<
  SettingsLogicDependencies,
  "userProfileImageService"
> {
  initialSearchQuery?: string;
  initialRoute?: "main" | "billing";
  hideTitle?: boolean;
  /** Shows the close button in the header. */
  onClose?: () => void;
}
export const SettingsComponent = forwardRef<
  SettingsComponentHandle,
  SettingsComponentProps
>(function SettingsComponent(
  { initialSearchQuery, initialRoute, onClose },
  ref,
) {
  const savedNoticeOverlay = useOverlay({
    kind: "toast",
    inline: true,
    closeOnClickOutside: false,
  });
  const context = useUIContext();
  const { agentChat, selfHosting } = context.uiCapabilities;
  const globalState = useLogicState(context.globalLogic);
  const user = globalState.user;
  const runtime = getMemexWebRuntimeConfig();
  const instanceAdminContext =
    user && runtime && runtime.publicOrigin !== HOSTED_MEMEX_PUBLIC_ORIGIN
      ? { publicOrigin: runtime.publicOrigin, userId: user.id }
      : undefined;
  const settingsPlugin = context.globalLogic.plugins.settings;
  const settingsPluginState = useLogicState(settingsPlugin);
  // The plugin keeps the settings of the previous account until a new load.
  const storedSettings = settingsPlugin.getSettingsOf(
    user?.id,
    settingsPluginState,
  );
  const { logic, state } = useLogic({
    LogicClass: SettingsLogic,
    deps: {
      services: context.services,
      globalLogic: context.globalLogic,
      bgModules: context.bgModules,
      storage: context.storage,
    },
    inputs: {
      events: context.events,
      uiCapabilities: context.uiCapabilities,
      shadowRoot: context.shadowRoot,
      instanceAdminContext,
      userProfileImageService: context.services.userProfileImage,
    },
  });
  const settings = state.settingsForSettingsRoute
    ? hydrateUserSettingsFromStorage(state.settingsForSettingsRoute)
    : storedSettings
      ? hydrateUserSettingsFromStorage(storedSettings)
      : storedSettings;
  const entitlements = user?.entitlements ?? null;
  const featureFlagAccessContext = createFeatureFlagAccessContext({
    user: {
      isAdmin: user?.isAdmin,
      betaChannel: user?.betaChannel,
      entitlements,
    },
    runtimeConfig: context.services.runtimeConfig,
  });
  const featureFlagStates = settings
    ? getVisibleFeatureFlagStates({
        config: settings.featureFlags.config,
        context: featureFlagAccessContext,
      })
    : [];
  const isKindleImportEnabled =
    !!settings &&
    isFeatureFlagEnabled({
      flagId: KINDLE_IMPORT_FEATURE_FLAG_ID,
      config: settings.featureFlags.config,
      context: featureFlagAccessContext,
    });
  const isXSyncEnabled =
    !!settings &&
    isFeatureFlagEnabled({
      flagId: X_SYNC_FEATURE_FLAG_ID,
      config: settings.featureFlags.config,
      context: featureFlagAccessContext,
    });
  const showBetaFeatures =
    import.meta.env.DEV || isFeatureFlagAdmin({ isAdmin: user?.isAdmin });
  const isPhoneApp = isNativePhoneApp(globalState.deviceInfo);
  const showAccountOverview = user != null || entitlements != null;
  const searchItems = settings
    ? getSettingsSearchItems({
        settings,
        featureFlagLabels: featureFlagStates.flatMap((flagState) =>
          [flagState.definition.label, flagState.definition.description].filter(
            (text) => text != null,
          ),
        ),
        isKindleImportEnabled,
        showBilling: showAccountOverview,
        showBetaFeatures,
        showInstanceAdmin:
          !!instanceAdminContext && state.instanceAdminAccess === true,
        isPhoneApp,
      })
    : null;
  const { logic: viewLogic, state: viewState } = useLogic({
    LogicClass: SettingsViewLogic,
    deps: {
      bgModules: context.bgModules,
      scrollbarShadowHost: context.services.webExtension
        .getRuntimeUrl("")
        .startsWith("chrome-extension:")
        ? context.shadowRoot?.host
        : undefined,
    },
    inputs: {
      settingsLogic: logic,
      settingsPlugin: context.globalLogic.plugins.settings,
      initialRoute,
      initialSearchQuery,
      setSearchQuery: logic.setSearchQuery,
      openSearchLink: logic.openSearchLink,
      clearSearchLink: logic.clearSearchLink,
      searchLinkQuery: state.searchLinkQuery,
      searchItems:
        // The link waits for the account and its admin check, or finds no page.
        initialSearchQuery === "Admin" &&
        (!user || (instanceAdminContext && state.instanceAdminAccess === null))
          ? null
          : searchItems,
      overlayRegistry: context.globalLogic,
      shortDatePattern:
        settings?.searchResultDateFormat.config.shortDatePattern,
      longDatePattern: settings?.searchResultDateFormat.config.longDatePattern,
      masterPrompt: settings?.aiChat.config.masterPrompt,
      xDeveloperCredentialFieldHints:
        state.xDeveloperCredentialStatus?.fieldHints,
    },
  });
  useImperativeHandle(
    ref,
    () => ({
      hasUnsavedEdits: () => false,
      saveUnsavedEdits: async () => true,
    }),
    [],
  );
  if (!settings || !searchItems) {
    return (
      <div className="relative flex h-full box-border items-center justify-center p-8">
        {onClose && (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close settings"
            className="absolute top-4.5 right-4 md:top-2.5"
          >
            <XIcon className="shrink-0" />
          </Button>
        )}
        <div
          className={cn(
            "flex w-full justify-center",
            // Narrow windows show a short sheet, where the button is over the alert.
            onClose && "pt-8 sm:pt-0",
          )}
        >
          {hasSettingsLoadFailed(state, settingsPluginState) ? (
            <Alert variant="error" role="alert">
              <CircleXIcon aria-hidden="true" />
              <AlertDescription>Could not load your settings.</AlertDescription>
              <AlertAction>
                <Button variant="outline" onClick={logic.retryLoad}>
                  Try again
                </Button>
              </AlertAction>
            </Alert>
          ) : (
            <Spinner role={"status"} aria-label={"Loading"} />
          )}
        </div>
      </div>
    );
  }
  const pageProps = {
    context,
    logic,
    state,
    viewLogic,
    viewState,
    settings,
    isPhoneApp,
  };
  const navGroups = getVisibleSettingsNavGroups(searchItems);
  const visiblePages = navGroups.flatMap((group) => group.pages);
  const activePage = visiblePages.includes(viewState.activePage)
    ? viewState.activePage
    : visiblePages[0];
  return (
    <>
      <SettingsShell
        navGroups={navGroups}
        activePage={activePage}
        viewLogic={viewLogic}
        viewState={viewState}
        searchQuery={state.searchQuery}
        searchResults={searchSettings(state.searchQuery, searchItems)}
        onClose={onClose}
        onPreloadPage={preloadSettingsPage}
      >
        {state.instanceAdminAccessError && (
          <Alert variant="error">
            <AlertDescription>
              Could not check access to instance administration.
            </AlertDescription>
          </Alert>
        )}
        {(state.showSavedMessage || state.settingsMutationError) && (
          <OverlayEnvironment overlay={savedNoticeOverlay}>
            <ToastPrimitive.Provider timeout={0}>
              <ToastPrimitive.Viewport render={<div className="contents" />}>
                <SettingsSavedNotice
                  message={
                    state.settingsMutationError
                      ? "Settings could not be saved. Your change was undone. Try again."
                      : "Settings saved"
                  }
                />
              </ToastPrimitive.Viewport>
            </ToastPrimitive.Provider>
          </OverlayEnvironment>
        )}
        {activePage === "appearance" ? (
          <AppearancePage {...pageProps} />
        ) : (
          <Suspense fallback={<SettingsPageLoadingFallback />}>
            {activePage === "shortcuts" && <ShortcutsPage {...pageProps} />}
            {activePage === "in-page" && <InPagePage {...pageProps} />}
            {activePage === "ai" && <AiPage {...pageProps} />}
            {activePage === "mcp" && <McpPage {...pageProps} />}
            {activePage === "integrations" && (
              <IntegrationsPage
                {...pageProps}
                isKindleImportEnabled={isKindleImportEnabled}
                isXSyncEnabled={isXSyncEnabled}
              />
            )}
            {activePage === "account" && <AccountPage {...pageProps} />}
            {activePage === "billing" && <BillingPage {...pageProps} />}
            {activePage === "activity" && <ActivityPage {...pageProps} />}
            {activePage === "labs" && (
              <LabsPage {...pageProps} featureFlagStates={featureFlagStates} />
            )}
            {activePage === "admin" && runtime && (
              <selfHosting.AdminPage
                auth={context.bgModules.auth}
                runtime={runtime}
                errorHandling={context.bgModules.errorHandling}
              />
            )}
          </Suspense>
        )}
      </SettingsShell>
      {state.aiProviderConnectionDialog ? (
        <Suspense fallback={null}>
          <agentChat.ProviderConnectionOverlay
            {...state.aiProviderConnectionDialog}
            bgModules={context.bgModules}
            globalLogic={context.globalLogic}
            services={context.services}
            isDashboard={context.shadowRoot == null}
            title="Add AI provider"
            subtitle="Connect a subscription or API key."
            onClose={logic.closeAiProviderConnection}
            onConnected={logic.onAiProviderConnected}
          />
        </Suspense>
      ) : null}
    </>
  );
});

function SettingsSavedNotice({ message }: { message: string }) {
  const id = useId();
  const manager = ToastPrimitive.useToastManager();
  const { add, close } = manager;
  // Effect: Base UI toast manager entry that shows the saved notice while this component is mounted and closes it on unmount.
  useLayoutEffect(() => {
    add({ id, timeout: 0 });
    return () => close(id);
  }, [id, add, close]);
  const toast = manager.toasts.find((entry) => entry.id === id);
  if (!toast) return null;
  return (
    <ToastPrimitive.Root
      toast={toast}
      swipeDirection={[]}
      className="fixed top-2.5 left-1/2 z-10000 w-max -translate-x-1/2 p-4 rounded-lg border bg-popover text-popover-foreground"
    >
      <ToastPrimitive.Title>{message}</ToastPrimitive.Title>
    </ToastPrimitive.Root>
  );
}
