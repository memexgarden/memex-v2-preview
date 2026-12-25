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

export const holdContentSaves = (browser: Browser) =>
  holdAnswers(browser, "**/api/v1/functions/save-content-entity");

export const holdContentLookups = (browser: Browser) =>
  holdAnswers(browser, "**/api/v1/functions/get-content-entities");

export const holdPdfUploads = (browser: Browser) =>
  holdAnswers(browser, "**/api/v1/functions/prepare-pdf-source-upload");

/**
 * Refuses each read of the settings. The profile, which the app reads first,
 * also holds them, so its answers arrive without them.
 */
export async function failSettingsLoad(browser: Browser) {
  const bootBundle = /\/rpc\/memex_get_current_user_boot_bundle/;
  const profile = /\/rpc\/memex_get_page_user_profile/;
  const settings =
    /\/rpc\/memex_get_current_user_settings|\/user_profiles\?select=settings|\/functions\/get-current-user-settings/;
  await browser.route(bootBundle, async (route) => {
    const response = await route.fetch();
    const bundle = await response.json<object>();
    await route.fulfill({ json: { ...bundle, profile: null } });
  });
  await browser.route(profile, async (route) => {
    const response = await route.fetch();
    const rows = await response.json<object[]>();
    await route.fulfill({
      json: rows.map((row) => ({ ...row, settings: null })),
    });
  });
  await browser.route(settings, (route) => route.abort());
  return {
    restore: async () => {
      for (const pattern of [bootBundle, profile, settings])
        await browser.unroute(pattern);
    },
  };
}

/** Holds the content of the references that a chat message needs before its run. */
export const holdReferenceContexts = (browser: Browser) =>
  holdAnswers(browser, "**/api/v1/functions/get-agent-reference-context");
