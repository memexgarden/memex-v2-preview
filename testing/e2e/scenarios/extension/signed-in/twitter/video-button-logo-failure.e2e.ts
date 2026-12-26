import { expect } from "e2e";
import { test } from "../../../../extension/fixtures.ts";
import { ExtensionXPostPageObject } from "../../../../page-objects/extension-x-post-page-object.ts";

// A real public X video post (the Memex announcement). The scenario needs
// E2E_EXTENSION_USER_AGENT: x.com answers a "HeadlessChrome" user agent with
// an HTTP error.
const POST_URL = "https://x.com/oli_tools/status/2003467669782032737";
const LOGO_FILE = "public/files/icons/memexlogosolid.svg";

test("a person sees one message when the logo of the X video buttons cannot load, and the button stays", async ({
  browser,
  screen,
  extension,
  signedInExtension,
  evidence,
}) => {
  expect(signedInExtension.id).toBeTruthy();
  const logo = await extension.failExtensionFile(browser, LOGO_FILE);
  try {
    const post = new ExtensionXPostPageObject(
      screen,
      extension.inPage(browser),
    );
    // Not `openWebsite()`: the message closes after a few seconds, so watch
    // for it while the page loads.
    await Promise.all([
      browser.goto(POST_URL),
      expect(post.logoError).toBeVisible({ timeout: 45_000 }),
    ]);
    await expect(post.logoError).toHaveCount(1);
    await expect(post.videoActions).toBeVisible();
    await evidence.capture("logo-failure", post.logoError, { layout: true });
  } finally {
    logo.restore();
  }
});
