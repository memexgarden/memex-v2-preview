import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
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

// Every note save goes through this backend function.
const SAVE_FUNCTION = "**/api/v1/functions/save-content-entity";
const FAILED_TEXT = "Bake at 230 degrees";
const SAVED_TEXT = "Bake at 250 degrees with steam";
const NEXT_NOTE = "Cool the loaf on a rack";

describe("a note edit made after a failed save", () => {
  test("keeps the newer text when the next visit sends the queued saves", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    const [page] = await saveCapturedPagesFromTwoDomains(account);
    const savedTexts = () => savedNoteTexts(backend, account, page.id);
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const appShell = new AppShellPageObject(app, screen);
    const notes = new NotesSidebarPageObject(screen);
    await library.goto();
    await library.openCardNotes(page.title);
    // The connection to the save function drops.
    await browser.route(SAVE_FUNCTION, (route) => route.abort());
    await notes.writeNewNote(FAILED_TEXT);
    await notes.saveNote();
    await expect(notes.note(FAILED_TEXT)).toBeVisible();
    await expect(notes.retrySaveButton(FAILED_TEXT)).toBeVisible();

    await browser.unroute(SAVE_FUNCTION);
    await notes.openNote(FAILED_TEXT);
    await notes.replaceEditedText(FAILED_TEXT, SAVED_TEXT);
    const saveFinished = browser.waitForResponse(SAVE_FUNCTION);
    await notes.saveEditedNote();
    await expect
      .poll(savedTexts)
      .toEqual([expect.stringContaining(SAVED_TEXT)]);

    // Until the app has the backend's answer, leaving the page asks first.
    await saveFinished;
    await notes.noteCard(SAVED_TEXT).hover();
    await expect(notes.noteSavedAge(SAVED_TEXT)).toBeVisible();
    await browser.reload();
    await expect(appShell.accountMenuButton).toBeEnabled();
    await library.openCardNotes(page.title);
    await expect(notes.note(SAVED_TEXT)).toBeVisible();
    // A new save ends after the queued saves of this visit were sent.
    await notes.writeNewNote(NEXT_NOTE);
    await notes.saveNote();
    await expect.poll(async () => (await savedTexts()).length).toBe(2);
    const texts = (await savedTexts()).join();
    expect(texts).toContain(SAVED_TEXT);
    expect(texts).not.toContain(FAILED_TEXT);
    await expect(notes.note(FAILED_TEXT)).toBeHidden();
  });
});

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
