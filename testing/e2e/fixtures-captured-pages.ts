import { readFileSync } from "node:fs";
import {
  requireOk,
  serviceHeaders,
  type TestAccount,
} from "./fixtures-backend.ts";

interface CapturedPage {
  id: string;
  url: string;
  title: string;
  externalId: string;
}

/**
 * Puts the two real public pages of
 * `testing/e2e/captures/web-pages-two-domains.json` in the account's library:
 * the Wikipedia page first, then the MDN page.
 *
 * Prerequisite only, for scenarios that list or filter saved pages by their
 * address. A page save needs the live page validation service, so the rows are
 * stored through the service role, like `createCitedPdfChatThread` does. The
 * pages have no body text: never use them to save, open, index or search text,
 * and never save the same addresses in another scenario.
 */
export async function addCapturedPagesFromTwoDomains(
  account: TestAccount,
): Promise<[wikipedia: CapturedPage, mdn: CapturedPage]> {
  const { pages } = JSON.parse(
    readFileSync(
      new URL("./captures/web-pages-two-domains.json", import.meta.url),
      "utf8",
    ),
  ) as { pages: [CapturedPage, CapturedPage] };
  const upsert = (table: string, rows: unknown[], operation: string) =>
    requireOk(`/api/v1/rest/${table}`, {
      method: "POST",
      headers: {
        ...serviceHeaders(),
        prefer: "resolution=ignore-duplicates,return=minimal",
      },
      body: JSON.stringify(rows),
      operation,
    });
  await upsert(
    "content_entities?on_conflict=id",
    pages.map(({ id, url, title, externalId }) => ({
      id,
      type: "web",
      user_id: null,
      external_id: externalId,
      metadata: { url, title },
    })),
    "Prerequisite captured pages",
  );
  await upsert(
    "user_content_entities?on_conflict=user_id,content_id",
    pages.map((page) => ({ user_id: account.id, content_id: page.id })),
    "Prerequisite captured pages in library",
  );
  return pages;
}
