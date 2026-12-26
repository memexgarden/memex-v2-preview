import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import {
  type BackendProbe,
  loseSaveConnection,
  signIn,
  type TestAccount,
  test,
} from "../../fixtures.ts";
import { saveCapturedPagesFromTwoDomains } from "../../fixtures-captured-pages.ts";
import { AddContentPageObject } from "../../page-objects/add-content-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { NotesSidebarPageObject } from "../../page-objects/notes-sidebar-page-object.ts";

const NOTE = "Fold the dough every 30 minutes";
// A stable, non-political public article.
const ARTICLE_URL = "https://en.wikipedia.org/wiki/Plate_tectonics";

describe("a save that failed because the connection was lost", () => {
  test("stores the note one time when the connection returns, without a reload", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
    evidence,
  }) => {
    const account = await accounts.create();
    const [page] = await saveCapturedPagesFromTwoDomains(account);
    const storedNotes = async () =>
      (await savedEntities(backend, account)).filter(
        ({ type }) => type === "annotation",
      );
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const notes = new NotesSidebarPageObject(screen);
    await library.goto();
    await library.openCardNotes(page.title);
    const connection = await loseSaveConnection(browser);
    await notes.writeNewNote(NOTE);
    await notes.saveNote();
    await expect(notes.retrySaveButton(NOTE)).toBeVisible();
    expect(await storedNotes()).toHaveLength(0);
    await evidence.capture("note-not-saved", notes.noteCard(NOTE));

    await connection.restore();

    await expect(notes.retrySaveButton(NOTE)).toBeHidden();
    await evidence.capture("note-after-reconnect", notes.noteCard(NOTE));
    await notes.noteCard(NOTE).hover();
    await expect(notes.noteSavedAge(NOTE)).toBeVisible();
    await expect.poll(async () => (await storedNotes()).length).toBe(1);
    expect(JSON.stringify(await storedNotes())).toContain(NOTE);
    await browser.reload();
    await library.openCardNotes(page.title);
    await expect(notes.note(NOTE)).toHaveCount(1);
    await expect(notes.retrySaveButton(NOTE)).toBeHidden();
    expect(await storedNotes()).toHaveLength(1);
  });

  test("replaces the failed link with the saved page, without a reload", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
    evidence,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    const addContent = new AddContentPageObject(app, screen);
    await addContent.goto();
    await expect(addContent.emptyLibraryMessage).toBeVisible();
    const connection = await loseSaveConnection(browser);
    await addContent.importUrls(ARTICLE_URL);
    await expect(addContent.failedImportCard(ARTICLE_URL)).toBeVisible();
    expect(await savedEntities(backend, account)).toHaveLength(0);
    await evidence.capture(
      "link-not-saved",
      addContent.failedImportCard(ARTICLE_URL),
    );

    await connection.restore();

    await expect
      .poll(async () => (await savedEntities(backend, account)).length, {
        timeout: 90_000,
      })
      .toBe(1);
    const [entity] = await savedEntities(backend, account);
    expect(entity!.metadata.normalized_url).toBe(
      "en.wikipedia.org/wiki/Plate_tectonics",
    );
    await expect(addContent.cardTitles(entity!.metadata.title!)).toHaveCount(1);
    await expect(addContent.failedImportCard(ARTICLE_URL)).toBeHidden();
    await evidence.capture(
      "link-after-reconnect",
      addContent.card(entity!.metadata.title!),
    );
  });
});

async function savedEntities(backend: BackendProbe, account: TestAccount) {
  const entries = await backend.rows<{ content_id: string }>(
    account,
    "user_content_entities",
  );
  if (entries.length === 0) return [];
  return backend.rows<{
    type: string;
    metadata: { title?: string; normalized_url?: string };
  }>(account, "content_entities", {
    id: `in.(${entries.map((entry) => entry.content_id).join(",")})`,
  });
}
