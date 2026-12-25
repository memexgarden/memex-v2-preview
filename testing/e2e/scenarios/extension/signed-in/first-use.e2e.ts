import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";
import { test } from "../../../extension/fixtures.ts";
import { ExtensionRibbonPageObject } from "../../../page-objects/extension-ribbon-page-object.ts";

// A page that nobody saved starts with a small standby, which loads the
// in-page UI at the first use. The other scenarios of this folder also start
// from it: the first selection is in highlight-text, the first shortcut in
// save-page-by-hotkey and the in-app navigation in spa-navigation.
//
// No other scenario may use the pages of this file: they share the account, and
// a page that somebody saved or asked the AI about loads the in-page UI at once.

const SAVED_PAGES_SQL = `
    select ce.id
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' = $2
      and coalesce(ce.metadata->>'unsaved', 'false') <> 'true'`;

const UI_HOST = "#memex-in-page-ui-host";
const STANDBY_HOST = "#memex-in-page-standby-host";

const isOnPage = (browser: Browser, host: string) =>
  browser.evaluate((selector: string) => {
    return document.querySelector(selector) !== null;
  }, host);

/**
 * What a person sees of the corner button, from its host element. Null until
 * the button is fully visible and at rest: it slides and turns into place.
 */
const readButtonLook = (browser: Browser, host: string) =>
  browser.evaluate((selector: string) => {
    const button = document
      .querySelector(selector)
      ?.shadowRoot?.querySelector('[aria-label="Open Memex actions"]');
    const frame = button?.parentElement;
    const logo = button?.querySelector('[aria-hidden="true"]');
    if (!button || !frame || !logo) return null;
    for (let part: Element | null = button; part; part = part.parentElement) {
      // An animation counts from its start, so also during its delay.
      if (part.getAnimations().length > 0) return null;
      if (getComputedStyle(part).opacity !== "1") return null;
    }
    // Both builds of the button write the same color in another notation.
    const context = new OffscreenCanvas(1, 1).getContext("2d");
    const toPixel = (color: string) => {
      if (!context) throw new Error("No canvas to read a color");
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    };
    const box = (element: Element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height].map((value) => Math.round(value * 2) / 2);
    };
    const frameStyle = getComputedStyle(frame);
    const tintStyle = getComputedStyle(frame, "::before");
    return {
      frame: box(frame),
      button: box(button),
      logo: box(logo),
      surface: toPixel(frameStyle.backgroundColor),
      border: toPixel(frameStyle.borderTopColor),
      borderWidth: [parseFloat(frameStyle.borderTopWidth)],
      tint:
        tintStyle.content === "none"
          ? null
          : toPixel(tintStyle.backgroundColor),
      ink: toPixel(getComputedStyle(logo).color),
    };
  }, host);

type ButtonLook = Awaited<ReturnType<typeof readButtonLook>>;

/** The parts that differ by more than the rounding of a color or a position. */
const lookDifferences = (before: ButtonLook, after: ButtonLook) => {
  if (!before || !after) return ["one of the buttons is not on the page"];
  const parts = Object.keys(before) as (keyof typeof before)[];
  return parts
    .filter((part) => {
      const was = before[part];
      const is = after[part];
      if (!was || !is) return was !== is;
      const rounding = ["frame", "button", "logo"].includes(part) ? 0.5 : 2;
      return was.some((value, index) => Math.abs(value - is[index]) > rounding);
    })
    .map(
      (part) =>
        `${part}: ${JSON.stringify(before[part])} became ${JSON.stringify(after[part])}`,
    );
};

test("a page that nobody saved loads the in-page UI only when the person uses Memex", async ({
  browser,
  extension,
  signedInExtension,
  extensionDb,
}) => {
  const pageUrl =
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/302";
  const params = [signedInExtension.id, pageUrl];
  expect(await extensionDb.query(SAVED_PAGES_SQL, params)).toHaveLength(0);
  await extension.openWebsite(browser, pageUrl);
  expect(await isOnPage(browser, STANDBY_HOST)).toBe(true);
  expect(await isOnPage(browser, UI_HOST)).toBe(false);

  const ribbon = new ExtensionRibbonPageObject(
    extension.inPage(browser),
    browser,
  );
  await ribbon.open();
  expect(await isOnPage(browser, UI_HOST)).toBe(true);
  await ribbon.savePage.tap();
  await expect(ribbon.saved).toBeVisible();
  await expect
    .poll(async () => (await extensionDb.query(SAVED_PAGES_SQL, params)).length)
    .toBe(1);

  // The saved page needs the UI at once: its button shows the saved status.
  await extension.openWebsite(browser, pageUrl);
  await expect.poll(() => isOnPage(browser, UI_HOST)).toBe(true);
  await expect.poll(() => isOnPage(browser, STANDBY_HOST)).toBe(false);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`the corner button looks the same before and after the in-page UI loads (${colorScheme})`, async ({
    browser,
    extension,
    signedInExtension,
  }) => {
    expect(signedInExtension.id).toBeTruthy();
    await browser.emulateMedia({ colorScheme });
    await extension.openWebsite(
      browser,
      "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/500",
    );
    const { trigger } = new ExtensionRibbonPageObject(
      extension.inPage(browser),
      browser,
    );
    const { width, height } = await browser.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
    }));
    // In the corner that reveals the button, but not yet close to the button.
    await browser.mouse.move(width * 0.87, height * 0.86);
    await expect(trigger).toBeVisible();
    let standbyLook: ButtonLook = null;
    await expect
      .poll(async () => {
        standbyLook = await readButtonLook(browser, STANDBY_HOST);
        return standbyLook !== null;
      })
      .toBe(true);
    expect(await isOnPage(browser, UI_HOST)).toBe(false);

    await browser.mouse.move(width - 40, height - 64);
    await expect.poll(() => isOnPage(browser, STANDBY_HOST)).toBe(false);
    await expect(trigger).toBeVisible();
    await expect
      .poll(async () =>
        lookDifferences(standbyLook, await readButtonLook(browser, UI_HOST)),
      )
      .toEqual([]);
  });
}

test("a first shortcut whose UI fails to load saves the page after 'Try again', once", async ({
  browser,
  extension,
  signedInExtension,
  extensionDb,
}) => {
  const pageUrl =
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/504";
  const params = [signedInExtension.id, pageUrl];
  expect(await extensionDb.query(SAVED_PAGES_SQL, params)).toHaveLength(0);

  const failure = await extension.failExtensionFile(
    browser,
    "content-script-ui.js",
  );
  const inPage = extension.inPage(browser);
  try {
    await extension.openWebsite(browser, pageUrl);
    await browser.keyboard.press("Alt+s");
    await expect(inPage.getByText("Memex could not load.")).toBeVisible();
  } finally {
    failure.restore();
  }
  expect(await extensionDb.query(SAVED_PAGES_SQL, params)).toHaveLength(0);

  await inPage.getByRole("button", "Try again").tap();
  await expect
    .poll(async () => (await extensionDb.query(SAVED_PAGES_SQL, params)).length)
    .toBe(1);
  await expect(inPage.getByText("Memex could not load.")).toBeHidden();
});
