import { expect } from "e2e";
import { test } from "../../../extension/fixtures.ts";

test("a PDF opened through the extension viewer link shows in the Memex reader", async ({
  browser,
  screen,
  extension,
  signedInExtension,
}) => {
  expect(signedInExtension.id).toBeTruthy();
  // A stable arXiv PDF; options.html#viewer is where the extension sends PDFs.
  const pdfUrl = "https://arxiv.org/pdf/1706.03762";
  await extension.openPage(browser, `options.html#viewer?url=${pdfUrl}`);
  await browser.waitForURL(
    new RegExp(`^${extension.namespace.serverOrigin}/read/`),
  );
  // The reader draws the pages as images, so the paper's own title shows only
  // as the title of the tab.
  await expect(browser).toHaveTitle("Attention Is All You Need", {
    timeout: 30_000,
  });
  await expect(
    screen.getByRole("button", { name: "Open PDF zoom controls", exact: true }),
  ).toBeVisible();
});
