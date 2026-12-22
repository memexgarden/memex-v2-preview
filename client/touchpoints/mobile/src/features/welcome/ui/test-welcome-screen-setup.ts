import type { WebView, WebViewMessageEvent } from "react-native-webview";
import type { ShareIntent } from "expo-share-intent";
import { MOBILE_AUTH_REQUIRED_MESSAGE_TYPE } from "@app/common/features/auth/mobile-auth-session-bridge";
import {
  MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
  MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import { nativeTokensByColorTheme } from "~/features/core/ui/tokens";
import { setupMobileAppTest } from "~/features/testing/setup";
import { WelcomeScreenLogic } from "./welcome-screen-logic";
import type { WelcomeScreenLogicProps } from "./welcome-screen-state";

const DASHBOARD_PAGE = "http://127.0.0.1:3000/dashboard";

export type WebViewSurfaceName = "main" | "child" | "auth" | "sidebar";

/** A web view stand-in that records what the Logic asks of it, in order. */
interface RecordedWebViewCall {
  surface: WebViewSurfaceName;
  method: string;
  args: unknown[];
}

const createRecordingWebView = (
  surface: WebViewSurfaceName,
  calls: RecordedWebViewCall[],
) => {
  const record =
    (method: string) =>
    (...args: unknown[]) => {
      calls.push({ surface, method, args });
    };
  return {
    injectJavaScript: record("injectJavaScript"),
    goBack: record("goBack"),
    goForward: record("goForward"),
    reload: record("reload"),
    stopLoading: record("stopLoading"),
    requestFocus: record("requestFocus"),
    postMessage: record("postMessage"),
    clearCache: record("clearCache"),
    clearHistory: record("clearHistory"),
  } as unknown as WebView;
};

export const emptyShareIntent: ShareIntent = {
  files: null,
  text: null,
  webUrl: null,
  type: null,
  meta: null,
};

/**
 * Builds a WelcomeScreenLogic with the mobile test services, the real
 * backgrounds and GlobalUILogic, and web views that record their calls.
 */
export async function setupWelcomeScreenTest(
  options: {
    inputs?: Partial<WelcomeScreenLogicProps>;
    initialize?: boolean;
  } = {},
) {
  const app = await setupMobileAppTest({});
  const webViewCalls: RecordedWebViewCall[] = [];
  const refs = {
    webViewRef: { current: createRecordingWebView("main", webViewCalls) },
    childWebViewRef: {
      current: createRecordingWebView("child", webViewCalls),
    },
    authWebViewRef: { current: createRecordingWebView("auth", webViewCalls) },
    sidebarWebViewRef: {
      current: createRecordingWebView("sidebar", webViewCalls),
    },
  };
  const onInitialPresentationReady = vi.fn();
  const resetShareIntent = vi.fn();
  const inputs: WelcomeScreenLogicProps = {
    background: app.background,
    globalState: app.globalLogic.state,
    tokens: nativeTokensByColorTheme.light,
    shareIntent: emptyShareIntent,
    resetShareIntent,
    isReady: true,
    hasShareIntent: false,
    searchParams: {},
    currentAppUrl: null,
    windowDimensions: { width: 390, height: 844, scale: 3, fontScale: 1 },
    nativeBottomSafeAreaInset: null,
    onInitialPresentationReady,
    ...refs,
    ...options.inputs,
  } as WelcomeScreenLogicProps;
  const logic = new WelcomeScreenLogic({
    services: app.services,
    globalLogic: app.globalLogic,
    initialInputs: inputs,
  });
  if (options.initialize !== false) {
    await logic.initialize();
  }
  let currentInputs = inputs;
  const viewModel = () => {
    const {
      webViewRef: _webViewRef,
      childWebViewRef: _childWebViewRef,
      authWebViewRef: _authWebViewRef,
      sidebarWebViewRef: _sidebarWebViewRef,
      ...viewModelInputs
    } = currentInputs;
    return logic.getViewModel(viewModelInputs, logic.state);
  };
  /** A bridge message that the dashboard in the main web view sends. */
  const sendFromDashboard = (data: unknown) =>
    viewModel().handleWebViewMessage(webViewMessage(DASHBOARD_PAGE, data));
  return {
    app,
    logic,
    webViewCalls,
    onInitialPresentationReady,
    resetShareIntent,
    /** The errors that the in-memory error handling test service recorded. */
    capturedErrors: (): unknown[] => {
      const errorHandling: object = app.services.errorHandling;
      return "errors" in errorHandling && Array.isArray(errorHandling.errors)
        ? errorHandling.errors
        : [];
    },
    /** Scripts injected into one surface, in order. */
    scriptsFor: (surface: WebViewSurfaceName) =>
      webViewCalls
        .filter(
          (call) =>
            call.surface === surface && call.method === "injectJavaScript",
        )
        .map((call) => String(call.args[0])),
    /** The view model for the current inputs and state, as index.tsx reads it. */
    viewModel,
    sendFromDashboard,
    /** The dashboard asks for a page: a website opens in the website view. */
    openPage: (
      url: string,
      options: { savedUrl?: string; selectorId?: string } = {},
    ) =>
      sendFromDashboard({
        type: MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
        url,
        returnToDashboard: true,
        ...options,
      }),
    /** The dashboard asks to go back, as its back button does. */
    goBack: () =>
      sendFromDashboard({
        type: MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
        command: "back",
      }),
    /** The dashboard asks for a sign-in. */
    requireAuth: (reason?: string) =>
      sendFromDashboard({ type: MOBILE_AUTH_REQUIRED_MESSAGE_TYPE, reason }),
    /**
     * The inputs with these changes. The test gives them to the Logic with
     * `logic.receiveInputs(...)`, as useNativeLogic does on a render.
     */
    nextInputs: (changes: Partial<WelcomeScreenLogicProps>) => {
      currentInputs = { ...currentInputs, ...changes };
      return currentInputs;
    },
    /** Lets queued microtasks (state reactions) and resolved promises run. */
    flush: async () => {
      for (let index = 0; index < 5; index++) {
        await Promise.resolve();
      }
    },
  };
}

export const webViewMessage = (
  url: string,
  data: unknown,
): WebViewMessageEvent =>
  ({
    nativeEvent: {
      url,
      data: typeof data === "string" ? data : JSON.stringify(data),
      title: "",
      loading: false,
      canGoBack: false,
      canGoForward: false,
      lockIdentifier: 0,
    },
  }) as unknown as WebViewMessageEvent;
