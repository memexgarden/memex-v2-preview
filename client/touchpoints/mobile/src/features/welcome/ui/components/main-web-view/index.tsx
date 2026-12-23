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
import {
  MainWebViewLayer,
  hiddenWebViewProps,
} from "../../welcome-screen-containers";

export interface MainWebViewProps {
  webViewRef: RefObject<WebView | null>;
  /** The page to show. A new URL makes a new web view. */
  url: string;
  /** The website view or the saved page covers this view. */
  isCovered: boolean;
  isSavedPageOpen: boolean;
  keyboardBottomInset: number;
  userAgent?: string;
  injectedJavaScriptBeforeContentLoaded: string;
  backgroundColor: string;
  isIosPlatform: boolean;
  onShouldStartLoadWithRequest: (request: ShouldStartLoadRequest) => boolean;
  onMessage: (event: WebViewMessageEvent) => void;
  onNavigationStateChange: (navigationState: WebViewNavigation) => void;
  onOpenWindow: (event: WebViewOpenWindowEvent) => void;
  onLoadEnd: (event: WebViewNavigationEvent | WebViewErrorEvent) => void;
  onError: (event: WebViewErrorEvent) => void;
  onHttpError: (event: WebViewHttpErrorEvent) => void;
  onRenderProcessGone: (event: WebViewRenderProcessGoneEvent) => void;
}

/** The main web view: the dashboard and other Memex pages. */
export function MainWebView(props: MainWebViewProps) {
  const { webViewRef } = props;
  return (
    <MainWebViewLayer
      hidden={props.isCovered && !props.isSavedPageOpen}
      backgroundColor={props.backgroundColor}
      paddingBottom={props.keyboardBottomInset}
    >
      <WebView
        key={props.url}
        {...hiddenWebViewProps(props.isCovered)}
        ref={webViewRef}
        source={{ uri: props.url }}
        originWhitelist={MOBILE_WEBVIEW_ORIGIN_WHITELIST}
        userAgent={props.userAgent}
        style={{
          flex: 1,
          backgroundColor: props.backgroundColor,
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
        scrollEnabled={!props.isIosPlatform}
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
    </MainWebViewLayer>
  );
}
