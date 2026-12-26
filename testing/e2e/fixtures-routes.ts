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

export async function interruptViewSharingChanges(browser: Browser) {
  const changes =
    /\/(?:share-view|delete-shared-view-link|set_view_public)(?:\?|$)/;
  await browser.route(changes, (route) => route.abort());
}

/**
 * The server handles each request at once, and the app gets the answers after
 * `release`. A request that is held before the server would fail after a
 * sign-out, because the server refuses the ended session.
 */
async function holdAnswers(browser: Browser, pattern: string | RegExp) {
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

/** Holds the read of a run that a chat connects to. */
export const holdRunReads = (browser: Browser) =>
  holdAnswers(browser, /\/executions\/[0-9a-f-]+$/);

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

/** Holds the pictures of MDN articles, which load from their own host. */
export const holdMdnPictures = (browser: Browser) =>
  holdAnswers(browser, "https://mdn.github.io/shared-assets/images/**");

/** The first Stop of a reply reaches the server only after `release`. */
export async function holdFirstStop(browser: Browser) {
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let sent = 0;
  const answers: number[] = [];
  await browser.route("**/executions/*/cancel", async (route) => {
    sent++;
    if (sent === 1) await released;
    const { status, headers, body } = await route.fetch();
    await route.fulfill({ status, headers, body: await body() });
    answers.push(status);
  });
  return { sent: () => sent, answers: () => answers, release };
}

/**
 * The connection drops for the reads that find out what a saved link opens.
 * After `hold` they wait, and drop when its result is called.
 */
export async function interruptLinkReads(browser: Browser) {
  const linkReads =
    /\/api\/v1\/(?:functions\/get-content-entities|rest\/user_content_entities)(?:\?|$)/;
  let released = Promise.resolve();
  let sent = 0;
  await browser.route(linkReads, async (route) => {
    sent++;
    await released;
    await route.abort();
  });
  return {
    sent: () => sent,
    hold: () => {
      let drop: () => void = () => {};
      released = new Promise<void>((resolve) => {
        drop = resolve;
      });
      return drop;
    },
    restore: () => browser.unroute(linkReads),
  };
}
