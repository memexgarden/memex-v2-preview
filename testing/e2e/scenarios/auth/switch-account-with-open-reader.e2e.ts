import { type Browser, describe, type WebApp } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import {
  type Accounts,
  addNote,
  createCitedPdfChatThread,
  signIn,
  test,
} from "../../fixtures.ts";
import { saveCapturedPage } from "../../fixtures-captured-pages.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { NotesSidebarPageObject } from "../../page-objects/notes-sidebar-page-object.ts";
import { SecondTabPageObject } from "../../page-objects/second-tab-page-object.ts";
import { ViewerPageObject } from "../../page-objects/viewer-page-object.ts";

// Pages of testing/e2e/captures/web-pages-two-domains.json.
const FIRST_PAGE_URL = "https://en.wikipedia.org/wiki/Echidna";
const SECOND_PAGE_URL =
  "https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/meter";
// The question of testing/e2e/captures/agent-chat-cited-pdf-turn.json.
const QUESTION =
  "Summarize the key ideas of this page in a clear and concise bullet list.";
const NOTE = "Ask the zoo about the puggles";
const DRAFT = "Compare this with my other notes";

async function setUp({
  app,
  browser,
  screen,
  accounts,
}: {
  app: WebApp;
  browser: Browser;
  screen: Screen;
  accounts: Accounts;
}) {
  const first = await accounts.create();
  const second = await accounts.create({ name: "Second Tester" });
  const secondPage = await saveCapturedPage(second, SECOND_PAGE_URL);
  const library = new LibraryPageObject(app, screen);
  return {
    first,
    viewer: new ViewerPageObject(app, screen, browser),
    nextLibraryCard: library.card(secondPage.title),
    /** Changes the account in a second tab while the reader stays open. */
    switchToSecond: async () => {
      const [readerTab] = browser.tabs();
      await new SecondTabPageObject(app, browser, screen).switchAccount(second);
      await readerTab!.activate();
    },
  };
}

describe("another account signs in while the reader is open", () => {
  test("closes the chat beside a PDF with its draft", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const { first, viewer, ...t } = await setUp({
      app,
      browser,
      screen,
      accounts,
    });
    const chat = await createCitedPdfChatThread(first);
    await signIn(app, browser, first);
    const ask = new AskChatPageObject(app, screen, browser);
    await viewer.open(chat.pdfId);
    await viewer.sidebarActionButton("Ask AI").click({ modifiers: ["Shift"] });
    await ask.openHistory();
    await ask.sourceHistoryThread(chat.pdfTitle, QUESTION).click();
    await expect(ask.sentMessage(QUESTION)).toBeVisible();
    await ask.typeMessage(DRAFT);
    await expect(ask.messageField).toHaveText(DRAFT);
    await evidence.capture("chat-of-first-account", undefined, {
      layout: true,
    });

    await t.switchToSecond();

    await evidence.capture("chat-after-account-change", undefined, {
      layout: true,
    });
    await expect(ask.sentMessage(QUESTION)).toBeHidden();
    await expect(ask.messageField).toBeHidden();
    await expect(t.nextLibraryCard).toBeVisible();
  });

  test("closes the notes sheet of a phone with its draft", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const { first, viewer, ...t } = await setUp({
      app,
      browser,
      screen,
      accounts,
    });
    const page = await saveCapturedPage(first, FIRST_PAGE_URL);
    await addNote(first, page.id, NOTE);
    await signIn(app, browser, first);
    const notes = new NotesSidebarPageObject(screen);
    await viewer.openOnPhone(page.id);
    await viewer.phoneFooterButton("Notes").click();
    await expect(notes.note(NOTE)).toBeVisible();
    const editor = viewer.phonePanelField("Note editor");
    await editor.click();
    await editor.pressSequentially(DRAFT);
    await expect(editor).toHaveText(DRAFT);
    await evidence.capture("phone-notes-of-first-account", undefined, {
      layout: true,
    });

    await t.switchToSecond();

    await evidence.capture("phone-notes-after-account-change", undefined, {
      layout: true,
    });
    await expect(notes.note(NOTE)).toBeHidden();
    await expect(editor).toBeHidden();
    await expect(t.nextLibraryCard).toBeVisible();
  });
});
