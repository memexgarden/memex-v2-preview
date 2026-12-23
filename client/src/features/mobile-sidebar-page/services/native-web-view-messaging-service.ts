import type { MobileSidebarMessagingServiceInterface } from "../types";

type WindowWithNativeBridge = Window & {
  ReactNativeWebView?: { postMessage(message: string): void };
};

export class NativeWebViewMessagingService implements MobileSidebarMessagingServiceInterface {
  constructor(private readonly deps: { viewWindow: WindowWithNativeBridge }) {}

  postMessage(message: { type: string }): void {
    this.deps.viewWindow.ReactNativeWebView?.postMessage(
      JSON.stringify(message),
    );
  }
}
