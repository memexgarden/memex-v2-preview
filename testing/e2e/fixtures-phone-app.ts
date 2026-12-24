import type { Browser } from "@e2e-dev/web";

/**
 * The phone app around the website: it offers to restore purchases and keeps
 * each request, but it never answers. Call it before the first page opens.
 */
export async function openInSilentPhoneApp(browser: Browser) {
  await browser.addInitScript(() => {
    if (window !== top) return;
    const messages: string[] = [];
    Object.assign(window, {
      __memexE2ePhoneAppMessages: messages,
      ReactNativeWebView: {
        postMessage: (message: string) => messages.push(message),
      },
      __memexHostEnvironment: {
        presentation: "touch",
        deviceType: "phone",
        capabilities: {
          nativeShell: true,
          nativeBrowser: true,
          nativeOAuth: true,
          nativePurchases: true,
          nativeRestorePurchases: true,
          nativeShare: true,
        },
      },
    });
  });
  return {
    /** How many times the page asked the phone app to restore a purchase. */
    restoreRequests: () =>
      browser.evaluate(
        () =>
          (
            Reflect.get(window, "__memexE2ePhoneAppMessages") as string[]
          ).filter((message) =>
            message.includes("MEMEX_MOBILE_RESTORE_PURCHASE_REQUEST"),
          ).length,
      ),
  };
}
