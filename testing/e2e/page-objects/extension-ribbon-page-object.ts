import type { Browser } from "@e2e-dev/web";
import type { Locator } from "e2e";

/**
 * The extension's action ribbon on a website: the corner trigger "Open
 * Memex actions" and the row of actions it turns into on hover, plus the
 * page-delete confirmation it opens. Build it on `extension.inPage(browser)`.
 * Locates by role and name only; never asserts.
 */
export class ExtensionRibbonPageObject {
  /** The corner trigger; hovering it swaps it for the ribbon. */
  readonly trigger: Locator;
  readonly savePage: Locator;
  /** Takes the place of "Save Page" once the page is saved; a click asks to delete it. */
  readonly saved: Locator;
  readonly addTags: Locator;
  readonly search: Locator;
  readonly ask: Locator;
  /** "Notes", or "Notes (n)" once the page has notes. */
  readonly notes: Locator;
  readonly blockSite: Locator;
  readonly settingsAndHelp: Locator;
  readonly hideForSession: Locator;
  readonly deletePageDialog: Locator;
  readonly confirmDeletePage: Locator;
  readonly cancelDeletePage: Locator;
  /** The notification a failed save shows ("Error saving page: …"). */
  readonly saveError: Locator;
  /** The notification that a new order of the actions was not saved. */
  readonly orderSaveError: Locator;

  constructor(
    readonly inPage: Locator,
    private readonly browser: Browser,
  ) {
    this.trigger = inPage.getByRole("button", "Open Memex actions");
    this.savePage = inPage.getByRole("button", {
      name: "Save Page",
      exact: true,
    });
    this.saved = inPage.getByRole("button", { name: "Saved", exact: true });
    this.addTags = inPage.getByRole("button", {
      name: "Add Tags",
      exact: true,
    });
    this.search = inPage.getByRole("button", {
      name: "Search",
      exact: true,
    });
    this.ask = inPage.getByRole("button", { name: "Ask", exact: true });
    this.notes = inPage.getByRole("button", { name: /^Notes( \(\d+\))?$/ });
    this.blockSite = inPage.getByRole("button", "Block this site");
    this.settingsAndHelp = inPage.getByRole("button", "Settings & help");
    this.hideForSession = inPage.getByRole(
      "button",
      "Hide Memex for this session",
    );
    this.deletePageDialog = inPage.getByRole(
      "alertdialog",
      "Delete page and all notes",
    );
    this.confirmDeletePage = this.deletePageDialog.getByRole("button", {
      name: "Delete",
      exact: true,
    });
    this.cancelDeletePage = this.deletePageDialog.getByRole("button", {
      name: "Cancel",
      exact: true,
    });
    this.saveError = inPage
      .getByRole("region", "Notifications")
      .getByRole("dialog", /^Error saving page:/);
    this.orderSaveError = inPage
      .getByRole("region", "Notifications")
      .getByRole("dialog", "Could not save the order of the buttons.");
  }

  /** Approach the corner without hovering the button, which would open the ribbon. */
  async reveal(): Promise<void> {
    await this.trigger.waitFor({ state: "attached" });
    const box = await this.trigger.boundingBox();
    if (!box) throw new Error("The corner trigger has no box");
    const height = await this.browser.evaluate(() => window.innerHeight);
    const distance = Math.max(50, height * 0.08);
    await this.browser.mouse.move(
      box.x + box.width / 2,
      box.y < height / 2 ? distance : height - distance,
    );
    await this.trigger.waitFor({ state: "visible" });
  }

  personalNotes(count: number): Locator {
    return this.trigger.getByLabel(`Personal notes (${count})`, {
      exact: true,
    });
  }

  sharedNotes(count: number): Locator {
    return this.trigger.getByLabel(`Shared notes (${count})`, {
      exact: true,
    });
  }

  /** "Notes (n)": the notes action once the page has n notes. */
  notesWithCount(count: number): Locator {
    return this.inPage.getByRole("button", {
      name: `Notes (${count})`,
      exact: true,
    });
  }

  /**
   * Opens the ribbon the way a person does: by moving the pointer onto the
   * corner trigger. (A tap is not possible: the hover replaces the trigger.)
   */
  async open(): Promise<void> {
    // Hidden, the trigger ignores the pointer, so a jump onto it never hovers it.
    await this.reveal();
    const box = await this.trigger.boundingBox();
    if (!box) {
      throw new Error('The "Open Memex actions" trigger has no box');
    }
    await this.browser.mouse.move(
      box.x + box.width / 2,
      box.y + box.height / 2,
    );
    await this.savePage.or(this.saved).waitFor({ state: "visible" });
  }

  /** While the auto-highlighter is on, the ribbon shows only its switch. */
  get deactivateAutoHighlighter(): Locator {
    return this.inPage.getByRole("switch", "Deactivate auto-highlighter");
  }

  /**
   * Turns the auto-highlighter on or off with its shortcut: the highlight
   * shortcut pressed twice while its modifier stays down (Alt+H, H), with
   * no text selected.
   */
  async toggleAutoHighlighterByShortcut(): Promise<void> {
    await this.browser.keyboard.down("Alt");
    try {
      await this.browser.keyboard.press("h");
      await this.browser.keyboard.press("h");
    } finally {
      await this.browser.keyboard.up("Alt");
    }
  }

  /**
   * While the auto-highlighter is on, its control ("Auto-Highlighter" with
   * the switch) stays in the ribbon's place without a hover.
   */
  async openAutoHighlighterControls(): Promise<void> {
    await this.deactivateAutoHighlighter.waitFor({ state: "visible" });
  }

  /** Opens the colors of the auto-highlighter, beside its switch. */
  get autoHighlighterColors(): Locator {
    return this.inPage.getByRole("button", "Open highlight colors");
  }

  /** A color of the open list by its label. The chosen one is pressed. */
  autoHighlighterColor(label: string): Locator {
    return this.inPage.getByRole("button", {
      name: new RegExp(`^${label}\\b`),
    });
  }

  /** Whether `first` is left of `second` in the ribbon. */
  async isBefore(first: Locator, second: Locator): Promise<boolean> {
    const [a, b] = await this.actionBoxes(first, second);
    return a.x < b.x;
  }

  /** Drags an action past the left edge of `target`, a place before it. */
  async dragBefore(action: Locator, target: Locator): Promise<void> {
    const [from, to] = await this.actionBoxes(action, target);
    const y = from.y + from.height / 2;
    await this.browser.mouse.move(from.x + from.width / 2, y);
    await this.browser.mouse.down();
    await this.browser.mouse.move(to.x + to.width / 2, y);
    await this.browser.mouse.move(to.x + 2, y);
    await this.browser.mouse.up();
  }

  private async actionBoxes(first: Locator, second: Locator) {
    const [a, b] = [await first.boundingBox(), await second.boundingBox()];
    if (!a || !b) throw new Error("An action of the ribbon has no box");
    return [a, b] as const;
  }

  /** Moves the pointer off the ribbon onto the page. */
  async leave(): Promise<void> {
    await this.browser.mouse.move(20, 400);
  }

  /**
   * Shift+click on "Ask": opens the chat composer with the page as its
   * reference instead of summarising the page at once.
   */
  async askWithShift(): Promise<void> {
    await this.browser.keyboard.down("Shift");
    try {
      await this.ask.tap();
    } finally {
      await this.browser.keyboard.up("Shift");
    }
  }

  /** Shift+click on "Save Page": the "save all tabs of this window" overlay. */
  async openSaveAllTabs(): Promise<void> {
    await this.browser.keyboard.down("Shift");
    try {
      await this.savePage.tap();
    } finally {
      await this.browser.keyboard.up("Shift");
    }
  }

  /** Shift+click on "Add Tags": the auto-tagging rules instead of the tag picker. */
  async openAutoTaggingRules(): Promise<void> {
    await this.browser.keyboard.down("Shift");
    try {
      await this.addTags.tap();
    } finally {
      await this.browser.keyboard.up("Shift");
    }
  }
}
