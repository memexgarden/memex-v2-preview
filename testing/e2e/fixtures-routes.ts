import type { Browser } from "@e2e-dev/web";

export async function interruptSummaryReads(browser: Browser, videoId: string) {
  const summaryRead = new RegExp(
    `/api/v1/rest/content_entities_relationships\\?.*target_id=eq\\.${videoId}`,
  );
  let count = 0;
  await browser.route(summaryRead, (route) => {
    count++;
    return route.abort();
  });
  return { count: () => count, restore: () => browser.unroute(summaryRead) };
}

/**
 * The server handles each request at once, and the app gets the answers after
 * `release`. A request that is held before the server would fail after a
 * sign-out, because the server refuses the ended session.
 */
async function holdAnswers(browser: Browser, pattern: string) {
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let sent = 0;
  let handled = 0;
  let delivered = 0;
  await browser.route(pattern, async (route) => {
    sent++;
    const { status, headers, body } = await route.fetch();
    const answer = await body();
    handled++;
    await released;
    await route.fulfill({ status, headers, body: answer });
    delivered++;
  });
  return {
    sent: () => sent,
    handled: () => handled,
    delivered: () => delivered,
    release,
  };
}

/**
 * Loses the connection of the open pages to the save function. The web engine
 * has no offline switch, so `restore` also sends the event with which a
 * browser tells its pages that the network is back.
 */
export async function loseSaveConnection(browser: Browser) {
  const saves = "**/api/v1/functions/save-content-entity";
  await browser.route(saves, (route) => route.abort());
  return {
    restore: async () => {
      await browser.unroute(saves);
      await browser.evaluate(() => {
        window.dispatchEvent(new Event("online"));
        return null;
      });
    },
  };
}

export const holdContentSaves = (browser: Browser) =>
  holdAnswers(browser, "**/api/v1/functions/save-content-entity");

export const holdContentLookups = (browser: Browser) =>
  holdAnswers(browser, "**/api/v1/functions/get-content-entities");

export const holdPdfUploads = (browser: Browser) =>
  holdAnswers(browser, "**/api/v1/functions/prepare-pdf-source-upload");
