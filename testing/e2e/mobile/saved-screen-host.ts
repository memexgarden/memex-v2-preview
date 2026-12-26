import type { Browser, WebApp } from "@e2e-dev/web";
import { PHONE_VIEWPORT } from "../page-objects/phone-dashboard-page-object.ts";

/** What the app sends to the saved screen for one share. */
export type SavedScreenState = {
  screenId: string;
  themeVariant: "light" | "dark";
  processingRequestId: string | null;
  saveError: string | null;
  signInRequired: boolean;
  saveQueue: { items: string[]; error: string | null };
  readerReady: boolean;
  readerError: string | null;
  canAnnotate: boolean;
};

/**
 * The saved screen in a browser, with the phone app around it: the app sends
 * its state when the page asks, records each call and leaves it open, so a
 * call that waits for the server stays in that wait.
 */
export async function openSavedScreen(
  app: WebApp,
  browser: Browser,
  initial: SavedScreenState,
) {
  await browser.setViewport(PHONE_VIEWPORT);
  await browser.addInitScript((state: SavedScreenState) => {
    const calls: string[] = [];
    const send = (next: SavedScreenState) =>
      window.dispatchEvent(
        new CustomEvent("memex-mobile-native-bridge-message", {
          detail: { type: "MEMEX_SAVED_PAGE_STATE", state: next },
        }),
      );
    Object.assign(window, {
      __memexE2eSavedScreen: { calls, send },
      ReactNativeWebView: {
        postMessage: (data: string) => {
          const message = JSON.parse(data);
          if (message.type === "MEMEX_SAVED_PAGE_READY") send(state);
          if (message.request) calls.push(message.request.methodName);
        },
      },
    });
  }, initial);
  await app.open("/mobile-saved-page/");
  return {
    send: (state: SavedScreenState) =>
      browser.evaluate((next: SavedScreenState) => {
        Reflect.get(window, "__memexE2eSavedScreen").send(next);
        return null;
      }, state),
    calls: (): Promise<string[]> =>
      browser.evaluate(
        () => Reflect.get(window, "__memexE2eSavedScreen").calls as string[],
      ),
  };
}
