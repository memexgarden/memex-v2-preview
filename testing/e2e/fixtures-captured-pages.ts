import { readFileSync } from "node:fs";
import {
  requireOk,
  serviceRows,
  type TestAccount,
  userHeaders,
} from "./fixtures-backend.ts";

interface CapturedPage {
  id: string;
  url: string;
  title: string;
}

/**
 * Saves the real public pages of
 * `testing/e2e/captures/web-pages-two-domains.json` for the account, or only
 * the page at `url`.
 *
 * The save brings the recorded page text, as a save from the browser does. The
 * backend then keeps that copy and calls no external page service, which
 * `savePage` needs a provider key for. The text is a short extract, so it is no
 * base for a scenario about the page content.
 */
async function saveCapturedPages(
  account: TestAccount,
  url?: string,
): Promise<CapturedPage[]> {
  const capture = JSON.parse(
    readFileSync(
      new URL("./captures/web-pages-two-domains.json", import.meta.url),
      "utf8",
    ),
  ) as { pages: { url: string; title: string; html: string }[] };
  const headers = await userHeaders(account);
  const saved: CapturedPage[] = [];
  for (const page of capture.pages) {
    if (url && page.url !== url) continue;
    const { entity } = await requireOk<{ entity: { id: string } }>(
      "/api/v1/functions/save-content-by-url",
      {
        method: "POST",
        headers,
        body: JSON.stringify(page),
        operation: "Prerequisite page save",
      },
    );
    saved.push({ id: entity.id, url: page.url, title: page.title });
  }
  return saved;
}

/** Saves both recorded pages: the Wikipedia page first, then the MDN page. */
export async function saveCapturedPagesFromTwoDomains(
  account: TestAccount,
): Promise<[wikipedia: CapturedPage, mdn: CapturedPage]> {
  const [wikipedia, mdn] = await saveCapturedPages(account);
  return [wikipedia!, mdn!];
}

/** Saves one of the recorded pages, so that two accounts have different pages. */
export async function saveCapturedPage(
  account: TestAccount,
  url: string,
): Promise<CapturedPage> {
  const [page] = await saveCapturedPages(account, url);
  if (!page) throw new Error(`No recorded page has the address ${url}.`);
  return page;
}

/**
 * Waits until text search can find the saved pages. A search that runs before
 * that keeps its empty result, and the app shows it again for the same words.
 */
export async function waitUntilSearchable(
  pages: readonly CapturedPage[],
): Promise<void> {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const rows = await serviceRows<{
      content_id: string;
      revision: number;
      indexed_revision: number;
    }>("qdrant_search_sync_queue", {
      select: "content_id,revision,indexed_revision",
      content_id: `in.(${pages.map((page) => page.id).join(",")})`,
    });
    const indexed = rows.filter(
      (row) =>
        Number(row.indexed_revision) > 0 &&
        Number(row.indexed_revision) >= Number(row.revision),
    );
    if (indexed.length === pages.length) return;
    if (Date.now() >= deadline) {
      throw new Error(
        `The saved pages are not in the search index after 60 seconds: ${JSON.stringify(rows)}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}
