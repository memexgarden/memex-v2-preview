import type { RefObject } from "react";
import { WebView } from "react-native-webview";
import type {
  ShouldStartLoadRequest,
  WebViewErrorEvent,
  WebViewHttpErrorEvent,
  WebViewMessageEvent,
  WebViewNavigation,
  WebViewNavigationEvent,
  WebViewOpenWindowEvent,
  WebViewRenderProcessGoneEvent,
} from "react-native-webview/lib/WebViewTypes";
import { MOBILE_WEBVIEW_ORIGIN_WHITELIST } from "../../mobile-webview-bridge";
import { ChildWebViewLayer } from "../../welcome-screen-containers";

/** What a browser shows behind a website that sets no background. */
const WEBSITE_BACKGROUND = "#ffffff";

export interface ChildWebViewProps {
  webViewRef: RefObject<WebView | null>;
  url: string;
  /** A new key makes a new web view. */
  runtimeKey?: string;
  isPageRevealed: boolean;
  isSavedPageOpen: boolean;
  /** The room that an open side panel takes from this view. */
  sidebarSideWidthPx: number;
  userAgent?: string;
  injectedJavaScriptBeforeContentLoaded: string;
  backgroundColor: string;
  isIosPlatform: boolean;
  onShouldStartLoadWithRequest: (request: ShouldStartLoadRequest) => boolean;
  onMessage: (event: WebViewMessageEvent) => void;
  onNavigationStateChange: (navigationState: WebViewNavigation) => void;
  onOpenWindow: (event: WebViewOpenWindowEvent) => void;
  onLoadStart: (event: WebViewNavigationEvent) => void;
  onLoadEnd: (event: WebViewNavigationEvent | WebViewErrorEvent) => void;
  onError: (event: WebViewErrorEvent) => void;
  onHttpError: (event: WebViewHttpErrorEvent) => void;
  onRenderProcessGone: (event: WebViewRenderProcessGoneEvent) => void;
}

/** The website view over the main web view. It is transparent until its page shows. */
export function ChildWebView(props: ChildWebViewProps) {
  const { webViewRef } = props;
  return (
    <ChildWebViewLayer
      importantForAccessibility={
        props.isSavedPageOpen ? "no-hide-descendants" : "auto"
      }
      accessibilityElementsHidden={props.isSavedPageOpen}
      pointerEvents={props.isPageRevealed ? "auto" : "none"}
      style={{
        opacity: props.isPageRevealed ? 1 : 0,
        right: props.sidebarSideWidthPx,
      }}
    >
      <WebView
        key={props.runtimeKey}
        ref={webViewRef}
        source={{
          uri: props.url,
        }}
        originWhitelist={MOBILE_WEBVIEW_ORIGIN_WHITELIST}
        userAgent={props.userAgent}
        style={{
          flex: 1,
          backgroundColor: WEBSITE_BACKGROUND,
        }}
        containerStyle={{
          backgroundColor: props.backgroundColor,
        }}
        injectedJavaScriptBeforeContentLoaded={
          props.injectedJavaScriptBeforeContentLoaded
        }
        onShouldStartLoadWithRequest={props.onShouldStartLoadWithRequest}
        onMessage={props.onMessage}
        onNavigationStateChange={props.onNavigationStateChange}
        onOpenWindow={props.onOpenWindow}
        onLoadStart={props.onLoadStart}
        onLoadEnd={props.onLoadEnd}
        onError={props.onError}
        onHttpError={props.onHttpError}
        onRenderProcessGone={props.onRenderProcessGone}
        automaticallyAdjustContentInsets={false}
        automaticallyAdjustsScrollIndicatorInsets={false}
        contentInsetAdjustmentBehavior="never"
        contentInset={{
          top: 0,
          left: 0,
          bottom: 0,
          right: 0,
        }}
        allowsBackForwardNavigationGestures={props.isIosPlatform}
        bounces={false}
        scalesPageToFit={true}
        setBuiltInZoomControls={true}
        setDisplayZoomControls={false}
        pagingEnabled={false}
        hideKeyboardAccessoryView={true}
        {...(props.isIosPlatform
          ? {
              keyboardDisplayRequiresUserAction: false,
            }
          : {})}
        sharedCookiesEnabled={true}
        thirdPartyCookiesEnabled={true}
        cacheEnabled={true}
        incognito={false}
        allowsInlineMediaPlayback={true}
        mediaPlaybackRequiresUserAction={false}
        javaScriptCanOpenWindowsAutomatically={true}
        setSupportMultipleWindows={true}
        webviewDebuggingEnabled={__DEV__}
      />
    </ChildWebViewLayer>
  );
}
