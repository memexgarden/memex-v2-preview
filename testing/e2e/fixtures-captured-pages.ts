import { readFileSync } from "node:fs";
import {
  requireOk,
  type TestAccount,
  userHeaders,
} from "./fixtures-backend.ts";

interface CapturedPage {
  id: string;
  url: string;
  title: string;
}

/**
 * Saves the two real public pages of
 * `testing/e2e/captures/web-pages-two-domains.json` for the account: the
 * Wikipedia page first, then the MDN page.
 *
 * The save brings the recorded page text, as a save from the browser does. The
 * backend then keeps that copy and calls no external page service, which
 * `savePage` needs a provider key for. The text is a short extract, so it is no
 * base for a scenario about the page content.
 */
export async function saveCapturedPagesFromTwoDomains(
  account: TestAccount,
): Promise<[wikipedia: CapturedPage, mdn: CapturedPage]> {
  const capture = JSON.parse(
    readFileSync(
      new URL("./captures/web-pages-two-domains.json", import.meta.url),
      "utf8",
    ),
  ) as { pages: { url: string; title: string; html: string }[] };
  const headers = await userHeaders(account);
  const saved: CapturedPage[] = [];
  for (const { url, title, html } of capture.pages) {
    const { entity } = await requireOk<{ entity: { id: string } }>(
      "/api/v1/functions/save-content-by-url",
      {
        method: "POST",
        headers,
        body: JSON.stringify({ url, title, html }),
        operation: "Prerequisite page save",
      },
    );
    saved.push({ id: entity.id, url, title });
  }
  return saved as [CapturedPage, CapturedPage];
}
