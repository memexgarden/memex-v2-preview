import { type Browser, describe, type WebApp } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import {
  type BackendProbe,
  signIn,
  type TestAccount,
  test,
} from "../../fixtures.ts";
import { saveCapturedPagesFromTwoDomains } from "../../fixtures-captured-pages.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { NotesSidebarPageObject } from "../../page-objects/notes-sidebar-page-object.ts";
import { SignInPageObject } from "../../page-objects/sign-in-page-object.ts";

// Every note save goes through this backend function.
const SAVE_FUNCTION = "**/api/v1/functions/save-content-entity";
const FIRST_TEXT = "Bake at 230 degrees";
const LATER_TEXT = "Bake at 250 degrees with steam";
const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };

describe("another account signs in while a note edit waits", () => {
  for (const viewport of [DESKTOP, PHONE]) {
    test(`keeps the edit for its account at ${viewport.width} px`, async ({
      app,
      browser,
      screen,
      accounts,
      backend,
    }) => {
      const owner = await accounts.create();
      const next = await accounts.create();
      const [page] = await saveCapturedPagesFromTwoDomains(owner);
      await signIn(app, browser, owner);
      await browser.setViewport(viewport);
      const library = new LibraryPageObject(app, screen);
      const notes = new NotesSidebarPageObject(screen);
      const [ownerTab] = browser.tabs();
      await library.goto();
      await library.openCardNotes(page.title);
      // The first save waits, then its connection drops.
      let drop = () => {};
      const dropped = new Promise<void>((resolve) => {
        drop = resolve;
      });
      let sent = 0;
      await browser.route(SAVE_FUNCTION, async (route) => {
        sent++;
        await dropped;
        await route.abort();
      });
      await notes.writeNewNote(FIRST_TEXT);
      await notes.saveNote();
      await expect.poll(() => sent).toBe(1);
      await notes.openNote(FIRST_TEXT);
      await notes.replaceEditedText(FIRST_TEXT, LATER_TEXT);
      await notes.saveEditedNote();
      await expect(notes.note(LATER_TEXT)).toBeVisible();

      // From a second tab the account changes while the notes stay open.
      const secondTab = await browser.newTab();
      await switchAccount({ app, browser, screen }, next);
      drop();

      await expect
        .poll(() => storedDrafts(browser), { timeout: 20_000 })
        .toContain(LATER_TEXT);
      const drafts = await storedDrafts(browser);
      expect(drafts).toContain(owner.id);
      expect(drafts).not.toContain(FIRST_TEXT);
      expect(drafts).not.toContain(next.id);
      expect(sent).toBe(1);
      await ownerTab!.activate();
      await expect(notes.note(LATER_TEXT)).toBeHidden();
      await ownerTab!.close();

      await secondTab.activate();
      await browser.unroute(SAVE_FUNCTION);
      await switchAccount({ app, browser, screen }, owner);
      // The app sends the first text again. That must not remove the edit.
      await expect
        .poll(() => savedNoteTexts(backend, owner, page.id), {
          timeout: 60_000,
        })
        .toEqual([expect.stringContaining(FIRST_TEXT)]);
      await browser.setViewport(viewport);
      await library.goto();
      await library.openCardNotes(page.title);
      await expect(notes.note(LATER_TEXT)).toBeVisible();
      await notes.retrySaveButton(LATER_TEXT).click();

      await expect
        .poll(() => savedNoteTexts(backend, owner, page.id), {
          timeout: 30_000,
        })
        .toEqual([expect.stringContaining(LATER_TEXT)]);
      await expect.poll(() => storedDrafts(browser)).toBe("");
    });
  }
});

/** Changes the account in the active tab. The account menu needs its width. */
async function switchAccount(
  { app, browser, screen }: { app: WebApp; browser: Browser; screen: Screen },
  account: TestAccount,
): Promise<void> {
  const appShell = new AppShellPageObject(app, screen);
  const signInPage = new SignInPageObject(app, screen);
  await browser.setViewport(DESKTOP);
  await appShell.goto();
  await appShell.signOut();
  await expect(signInPage.heading).toBeVisible();
  await signInPage.openEmailLogIn();
  await signInPage.signIn(account);
  await expect(appShell.accountMenuButton).toBeVisible({ timeout: 30_000 });
}

/** The unsaved notes in the storage of the browser, read without the app. */
function storedDrafts(browser: Browser): Promise<string> {
  return browser.evaluate(() =>
    Object.entries(localStorage)
      .filter(([key]) => key.includes("unsaved-annotation-saves"))
      .map(([, value]) => value)
      .join(),
  );
}

/** The stored notes that are linked to the page. */
async function savedNoteTexts(
  backend: BackendProbe,
  account: TestAccount,
  pageId: string,
): Promise<string[]> {
  const links = await backend.rows<{ source_id: string }>(
    account,
    "content_entities_relationships",
    { select: "source_id", target_id: `eq.${pageId}` },
  );
  if (links.length === 0) return [];
  const rows = await backend.rows<Record<string, unknown>>(
    account,
    "content_entities",
    {
      select: "*",
      type: "eq.annotation",
      id: `in.(${links.map((link) => link.source_id).join(",")})`,
    },
  );
  return rows.map((row) => JSON.stringify(row));
}
