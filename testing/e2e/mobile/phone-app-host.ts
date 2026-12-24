import type { Browser } from "@e2e-dev/web";

/**
 * Gives the web app what the native phone app tells its web view before the
 * web app starts. Call it before the first `app.open`.
 */
export async function runInPhoneApp(browser: Browser): Promise<void> {
  await browser.addInitScript(() => {
    Object.assign(window, {
      __memexHostEnvironment: {
        presentation: "touch",
        deviceType: "phone",
        capabilities: {
          nativeShell: true,
          nativeBrowser: false,
          nativeOAuth: false,
          nativePurchases: false,
          nativeRestorePurchases: false,
          nativeShare: false,
        },
      },
    });
  });
}
