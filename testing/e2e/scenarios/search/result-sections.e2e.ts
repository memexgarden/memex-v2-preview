import { describe } from "@e2e-dev/web";
import { expect, type Locator } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";

// Real public pages. Checked against the text Memex indexed from these live
// pages on 2026-12-24: only the Moss article has both "peat" and "moss"; the
// Lichen article has one of the two words.
const MOSS = "https://en.wikipedia.org/wiki/Moss";
const LICHEN = "https://en.wikipedia.org/wiki/Lichen";
const QUERY = "peat moss";

describe("search result sections", () => {
  test("lists pages with all the words under Good matches, then the loosely related ones", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const seeded = await accounts.seeded("librarySixteen");
    const moss = seeded.page(MOSS).title!;
    const lichen = seeded.page(LICHEN).title!;
    await signIn(app, browser, seeded.account);
    const library = new LibraryPageObject(app, screen);
    await library.goto();

    await library.searchUntilShown(QUERY, moss);

    const good = library.resultsSectionTitle("Good matches");
    const related = library.resultsSectionTitle("Loosely related");
    await expect(good).toBeVisible();
    await expect(related).toBeVisible();
    await evidence.capture("sections", good, { layout: true });
    expect(await topOf(good)).toBeLessThan(await topOf(library.card(moss)));
    expect(await topOf(library.card(moss))).toBeLessThan(await topOf(related));
    // Each section starts in the first column, also after another list.
    expect((await library.cards.nth(1).boundingBox())!.x).toBeCloseTo(
      (await library.card(moss).boundingBox())!.x,
      0,
    );
    await library.card(lichen).scrollIntoView();
    expect(await topOf(related)).toBeLessThan(
      await topOf(library.card(lichen)),
    );

    // A phone has only one layout and no button for the other one.
    if ((await browser.evaluate(() => window.innerWidth)) > 390) {
      await library.scrollToStartOfResults();
      await library.layoutButton("Grid").click();
      await expect(library.layoutButton("List")).toBeVisible();
      await expect(related).toBeVisible();
      await good.scrollIntoView();
      await evidence.capture("sections-other-layout", good, { layout: true });
      expect(await topOf(library.card(moss))).toBeLessThan(
        await topOf(related),
      );
    }

    // Sorted by date, a good match is no longer first, so nothing is grouped.
    await library.sortBy("Newest");

    await expect(good).toBeHidden();
    await expect(related).toBeHidden();
  });

  test("ends an AI search after ten loosely related results", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const seeded = await accounts.seeded("librarySixteen");
    await signIn(app, browser, seeded.account);
    const library = new LibraryPageObject(app, screen);
    await library.goto();
    await library.chooseSearchMode("Use AI search");

    // More than ten of the 16 pages are loosely related to this.
    await library.searchUntilShown("moss organisms", seeded.page(MOSS).title!);

    const related = library.resultsSectionTitle("Loosely related");
    await expect(library.resultsSectionTitle("Good matches")).toBeVisible();
    await expect(related).toBeVisible();
    await library.scrollToEndOfResults();
    await expect(library.endOfResults).toBeVisible();
    await library.endOfResults.scrollIntoView();
    await evidence.capture("ai-search-end", library.endOfResults);
    const start = await topOf(related);
    const tops = await Promise.all((await library.cards.all()).map(topOf));
    expect(tops.filter((top) => top > start)).toHaveLength(10);
  });
});

async function topOf(locator: Locator): Promise<number> {
  return (await locator.boundingBox())!.y;
}
