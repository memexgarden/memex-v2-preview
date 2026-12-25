import type { Browser } from "@e2e-dev/web";
import {
  namespaceEnvironment,
  signInExtensionTestAccount,
} from "./fixture-gateway.ts";
import type { ExtensionTestUser } from "./fixture-types.ts";
import type { ExtensionNamespace } from "./namespace.ts";

/** The server sends the browser from this address to the page of the provider. */
const PROVIDER_START = "**/api/v1/auth/authorize?**";

/** The web app records its sign-in link here. The extension then asks for it. */
const SIGN_IN_LINK = "**/api/v1/auth/extension-link";

/**
 * Sends the sign-in link of the web app late, as on a slow connection. With
 * `after`, the delay starts only then.
 */
export function delaySignInLink(
  browser: Browser,
  ms: number,
  after?: Promise<void>,
): Promise<void> {
  return browser.route(SIGN_IN_LINK, async (route) => {
    await after;
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.continue();
  });
}

/**
 * Shows a local page in place of the sign-in page of the provider. Its link
 * returns to the address that the web app asked for, with a real session of
 * `account`, as the server does after a provider sign-in.
 *
 * `cutsOffOpener` gives the page the header with which some providers separate
 * their window from the page that opened it.
 */
export async function showLocalProviderPage({
  browser,
  namespace,
  account,
  cutsOffOpener = false,
}: {
  browser: Browser;
  namespace: ExtensionNamespace;
  account: ExtensionTestUser;
  cutsOffOpener?: boolean;
}): Promise<void> {
  const session = await signInExtensionTestAccount(
    namespace,
    await namespaceEnvironment(namespace),
    account,
  );
  await browser.route(PROVIDER_START, async (route) => {
    const returnUrl = new URL(
      new URL(route.request.url).searchParams.get("redirect_to")!,
    );
    returnUrl.hash = new URLSearchParams({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_in: String(session.expires_in),
      token_type: session.token_type,
    }).toString();
    await route.fulfill({
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        ...(cutsOffOpener && { "cross-origin-opener-policy": "same-origin" }),
      },
      body: `<!doctype html><title>Test provider</title><h1>Test provider</h1><a href="${returnUrl.href.replaceAll("&", "&amp;")}">Allow</a>`,
    });
  });
}
