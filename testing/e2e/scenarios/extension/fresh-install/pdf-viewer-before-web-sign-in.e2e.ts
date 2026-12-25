import { expect } from "e2e";
import { test } from "../../../extension/fixtures.ts";
import { ExtensionSignInPageObject } from "../../../page-objects/extension-sign-in-page-object.ts";

// The web app takes the extension's sign-in over through this request.
const SIGN_IN_LINK_RESTORE = "**/api/v1/auth/extension-link/session";
// A stable arXiv PDF, and the paper's own title from its first page. The reader
// shows the file name until the server has read the title.
const PDF_URL = "https://arxiv.org/pdf/1706.03762";
const PAPER_TITLE = /^(?:Attention Is All You Need|1706\.03762v\d+\.pdf)$/;

test("a PDF opened through the extension viewer link before the web app has the sign-in still shows in the reader", async ({
  browser,
  screen,
  extension,
  extensionUser,
}) => {
  // Prerequisite: the web app has not taken the sign-in over yet. Its
  // take-over is refused until the reader opens; then it is held, as on a
  // loaded machine, until the reader has asked for it.
  let restorePhase: "refuse" | "hold" = "refuse";
  let refusedRestores = 0;
  let heldReaderRestores = 0;
  let releaseRestores: () => void = () => {};
  const restoresReleased = new Promise<void>((resolve) => {
    releaseRestores = resolve;
  });
  await browser.route(SIGN_IN_LINK_RESTORE, async (route) => {
    if (restorePhase === "refuse") {
      refusedRestores++;
      await route.abort();
      return;
    }
    if (/\/read\//.test(route.request.headers.referer ?? "")) {
      heldReaderRestores++;
    }
    await restoresReleased;
    await route.continue();
  });
  await extension.openOptions(browser, "auth");
  const signIn = new ExtensionSignInPageObject(screen);
  await expect(signIn.heading).toBeVisible();
  await signIn.logInWithEmail(extensionUser.email, extensionUser.password);
  // The login ends by opening the web app in this tab. Leaving earlier would
  // let it replace the reader.
  await browser.waitForURL(new RegExp(`^${extension.namespace.serverOrigin}/`));
  await expect.poll(() => refusedRestores).toBeGreaterThan(0);
  restorePhase = "hold";

  await extension.openPage(browser, `options.html#viewer?url=${PDF_URL}`);
  await browser.waitForURL(
    new RegExp(`^${extension.namespace.serverOrigin}/read/`),
  );
  await expect.poll(() => heldReaderRestores).toBe(1);
  releaseRestores();

  await expect(browser).toHaveTitle(PAPER_TITLE, { timeout: 30_000 });
  await expect(browser).toHaveURL(
    new RegExp(`^${extension.namespace.serverOrigin}/read/`),
  );
  await browser.unroute(SIGN_IN_LINK_RESTORE);
});
