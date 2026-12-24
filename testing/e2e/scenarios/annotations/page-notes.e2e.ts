import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import {
  addNote,
  type BackendProbe,
  signIn,
  type TestAccount,
  test,
} from "../../fixtures.ts";
import { saveCapturedPagesFromTwoDomains } from "../../fixtures-captured-pages.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { NotesSidebarPageObject } from "../../page-objects/notes-sidebar-page-object.ts";

const NOTE_SAVE_FUNCTION = "**/api/v1/functions/save-content-entity";
const NOTE_DELETE_FUNCTION = "**/api/v1/functions/delete-content-entity";

interface AnnotationLink {
  source_id: string;
}

describe("notes on a saved page", () => {
  test("adds a page note, and shows it after a reload", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    const [page] = await saveCapturedPagesFromTwoDomains(account);
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const appShell = new AppShellPageObject(app, screen);
    const notes = new NotesSidebarPageObject(screen);
    await library.goto();
    await expect(library.card(page.title)).toBeVisible();
    const before = await noteIdsOf(backend, account, page.id);

    await library.openCardNotes(page.title);
    await expect(notes.emptyState).toBeVisible();
    await notes.writeNewNote("Feed the starter twice a day");
    await notes.saveNote();

    await expect(notes.note("Feed the starter twice a day")).toBeVisible();
    await expect
      .poll(async () => (await noteIdsOf(backend, account, page.id)).length)
      .toBe(before.length + 1);
    const [created] = (await noteIdsOf(backend, account, page.id)).filter(
      (id) => !before.includes(id),
    );
    expect(await noteText(backend, account, created!)).toContain(
      "Feed the starter twice a day",
    );
    // Until the app has the backend's answer, leaving the page asks first.
    // The age shows while the note card is hovered.
    await notes.noteCard("Feed the starter twice a day").hover();
    await expect(
      notes.noteSavedAge("Feed the starter twice a day"),
    ).toBeVisible();
    await browser.reload();
    await expect(appShell.accountMenuButton).toBeEnabled();
    await library.openCardNotes(page.title);
    await expect(notes.note("Feed the starter twice a day")).toBeVisible();
  });

  test("edits a note, keeps the same note, and shows the new text after a reload", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    const [page] = await saveCapturedPagesFromTwoDomains(account);
    const note = await addNote(account, page.id, "Bake at 230 degrees");
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const appShell = new AppShellPageObject(app, screen);
    const notes = new NotesSidebarPageObject(screen);
    await library.goto();
    await library.openCardNotes(page.title);
    await expect(notes.note(note.text)).toBeVisible();

    await notes.openNote(note.text);
    await notes.replaceEditedText(note.text, "Bake at 250 degrees with steam");
    const saveFinished = browser.waitForResponse(NOTE_SAVE_FUNCTION);
    await notes.saveEditedNote();

    await expect(notes.note("Bake at 250 degrees with steam")).toBeVisible();
    await expect(notes.note(note.text)).toBeHidden();
    await expect
      .poll(async () => noteText(backend, account, note.id))
      .toContain("Bake at 250 degrees with steam");
    expect(await noteIdsOf(backend, account, page.id)).toEqual([note.id]);
    // Until the app has the backend's answer, leaving the page asks first.
    await saveFinished;
    await notes.noteCard("Bake at 250 degrees with steam").hover();
    await expect(
      notes.noteSavedAge("Bake at 250 degrees with steam"),
    ).toBeVisible();
    await browser.reload();
    await expect(appShell.accountMenuButton).toBeEnabled();
    await library.openCardNotes(page.title);
    await expect(notes.note("Bake at 250 degrees with steam")).toBeVisible();
  });

  test("cancels an edit and keeps the saved text", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    const [page] = await saveCapturedPagesFromTwoDomains(account);
    const note = await addNote(account, page.id, "Rest the dough overnight");
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const appShell = new AppShellPageObject(app, screen);
    const notes = new NotesSidebarPageObject(screen);
    await library.goto();
    await library.openCardNotes(page.title);

    await notes.openNote(note.text);
    await notes.replaceEditedText(note.text, "Skip the rest");
    await notes.cancelEditedNote();

    await expect(notes.note(note.text)).toBeVisible();
    await expect(notes.note("Skip the rest")).toBeHidden();
    await browser.reload();
    await expect(appShell.accountMenuButton).toBeEnabled();
    await library.openCardNotes(page.title);
    await expect(notes.note(note.text)).toBeVisible();
    expect(await noteText(backend, account, note.id)).toContain(note.text);
  });

  test("deletes one note and keeps the other", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    const [page] = await saveCapturedPagesFromTwoDomains(account);
    const kept = await addNote(
      account,
      page.id,
      "Use rye flour for the starter",
    );
    const removed = await addNote(
      account,
      page.id,
      "Score the loaf before baking",
    );
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const appShell = new AppShellPageObject(app, screen);
    const notes = new NotesSidebarPageObject(screen);
    await library.goto();
    await library.openCardNotes(page.title);
    await expect(notes.note(removed.text)).toBeVisible();

    await notes.chooseNoteAction(removed.text, "Delete");
    await expect(notes.deleteConfirmation).toBeVisible();
    const deleteFinished = browser.waitForResponse(NOTE_DELETE_FUNCTION);
    await notes.confirmDelete();

    await expect(notes.note(removed.text)).toBeHidden();
    await expect(notes.note(kept.text)).toBeVisible();
    // Until the app has the backend's answer, leaving the page asks first.
    await deleteFinished;
    await expect
      .poll(async () => noteIdsOf(backend, account, page.id))
      .toEqual([kept.id]);
    await browser.reload();
    await expect(appShell.accountMenuButton).toBeEnabled();
    await library.openCardNotes(page.title);
    await expect(notes.note(kept.text)).toBeVisible();
    await expect(notes.note(removed.text)).toBeHidden();
  });

  test("keeps the note when the delete is cancelled", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    const [page] = await saveCapturedPagesFromTwoDomains(account);
    const note = await addNote(
      account,
      page.id,
      "Keep the starter in the fridge",
    );
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const appShell = new AppShellPageObject(app, screen);
    const notes = new NotesSidebarPageObject(screen);
    await library.goto();
    await library.openCardNotes(page.title);

    await notes.chooseNoteAction(note.text, "Delete");
    await notes.cancelDelete();

    await expect(notes.deleteConfirmation).toBeHidden();
    await expect(notes.note(note.text)).toBeVisible();
    await browser.reload();
    await expect(appShell.accountMenuButton).toBeEnabled();
    await library.openCardNotes(page.title);
    await expect(notes.note(note.text)).toBeVisible();
    expect(await noteIdsOf(backend, account, page.id)).toEqual([note.id]);
  });
});

/** Ids of the account's notes linked to the page. */
async function noteIdsOf(
  backend: BackendProbe,
  account: TestAccount,
  pageId: string,
): Promise<string[]> {
  const links = await backend.rows<AnnotationLink>(
    account,
    "content_entities_relationships",
    { select: "source_id", target_id: `eq.${pageId}` },
  );
  if (links.length === 0) return [];
  const rows = await backend.rows<{ id: string }>(account, "content_entities", {
    select: "id",
    type: "eq.annotation",
    id: `in.(${links.map((link) => link.source_id).join(",")})`,
  });
  return rows.map((row) => row.id).sort();
}

async function noteText(
  backend: BackendProbe,
  account: TestAccount,
  noteId: string,
): Promise<string> {
  const rows = await backend.rows<Record<string, unknown>>(
    account,
    "content_entities",
    { select: "*", id: `eq.${noteId}` },
  );
  return JSON.stringify(rows[0] ?? null);
}
