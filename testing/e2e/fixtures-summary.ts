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
