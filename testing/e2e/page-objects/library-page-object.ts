import type { WebApp } from "@e2e-dev/web";
import type { Locator, Screen } from "e2e";

/**
 * The dashboard library and search surface: the search bar, the result
 * cards and their action menus, the empty states and the selection bar.
 */
export class LibraryPageObject {
  readonly #app: WebApp;
  readonly #screen: Screen;

  constructor(app: WebApp, screen: Screen) {
    this.#app = app;
    this.#screen = screen;
  }

  async goto(): Promise<void> {
    await this.#app.open("/dashboard");
  }

  async openAddress(address: string): Promise<void> {
    await this.#app.open(address);
  }

  get searchField(): Locator {
    return this.#screen.getByRole("textbox", {
      name: "Search",
      exact: true,
    });
  }

  get searchModeSelect(): Locator {
    return this.#screen.getByRole("combobox", {
      name: "Search mode",
      exact: true,
    });
  }

  /** The message box of the Ask route. */
  get askMessageField(): Locator {
    return this.#screen.getByRole("textbox", {
      name: "Chat message",
      exact: true,
    });
  }

  /** What Ask shows before an AI connection exists. */
  get askConnectorGate(): Locator {
    return this.#screen.getByRole("heading", {
      name: "Connect your AI to use Ask",
      exact: true,
    });
  }

  get agentSetup(): Locator {
    return this.#screen.getByRole("dialog", {
      name: "Connect your AI to use Ask",
      exact: true,
    });
  }

  agentSetupButton(
    name: "ChatGPT" | "Claude" | "Grok" | "OpenRouter" | "Close",
  ): Locator {
    return this.agentSetup.getByRole("button", { name, exact: true });
  }

  /** Every result card on screen. */
  get cards(): Locator {
    return this.#screen.getByRole("article");
  }

  /** The result card of a saved item, named by its title. */
  card(title: string): Locator {
    return this.#screen.getByRole("article", { name: title, exact: true });
  }

  resultsSectionTitle(name: "Good matches" | "Loosely related"): Locator {
    return this.#screen.getByRole("heading", { name, exact: true });
  }

  cardActionsButton(title: string): Locator {
    return this.#screen.getByRole("button", {
      name: `Actions for ${title}`,
      exact: true,
    });
  }

  cardActionsMenu(title: string): Locator {
    return this.#screen.getByRole("menu", {
      name: `Actions for ${title}`,
      exact: true,
    });
  }

  async expandCard(title: string): Promise<void> {
    await this.card(title)
      .getByRole("button", { name: "Expand result card", exact: true })
      .click();
  }

  collapseCardButton(title: string): Locator {
    return this.card(title).getByRole("button", {
      name: "Collapse result card",
      exact: true,
    });
  }

  /** A command in the open card actions menu, such as "Tag" or "Delete". */
  menuItem(label: string): Locator {
    return this.#screen.getByRole("menuitem", {
      name: new RegExp(`^${escapeRegExp(label)}\\b`),
    });
  }

  /** The "Select" toggle of a hovered card. */
  cardSelectButton(title: string): Locator {
    return this.card(title).getByRole("button", {
      name: "Select",
      exact: true,
    });
  }

  get emptyLibraryHeading(): Locator {
    // The heading breaks its line after "Save something".
    return this.#screen.getByText(/^Save something\s*to get started$/);
  }

  get emptyLibraryHint(): Locator {
    return this.#screen.getByText(
      "Bulk import or drag & drop files into here.",
      { exact: true },
    );
  }

  /**
   * The "Add content" button of the empty-library panel. The action bar has
   * a button with the same name that renders first.
   */
  get emptyLibraryAddContentButton(): Locator {
    return this.#screen
      .getByRole("button", { name: "Add content", exact: true })
      .last();
  }

  get addContentDialog(): Locator {
    return this.#screen.getByRole("dialog", {
      name: "Add content",
      exact: true,
    });
  }

  get noResultsMessage(): Locator {
    return this.#screen.getByText("No results found", { exact: true });
  }

  get noResultsHint(): Locator {
    return this.#screen.getByText("Try adjusting your search terms", {
      exact: true,
    });
  }

  get endOfResults(): Locator {
    return this.#screen.getByText("End of results", { exact: true });
  }

  get searchError(): Locator {
    return this.#screen.getByText("Search stream closed before completion", {
      exact: true,
    });
  }

  get clearFiltersButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Clear filters",
      exact: true,
    });
  }

  async search(query: string): Promise<void> {
    await this.searchField.fill(query);
    await this.searchField.press("Enter");
  }

  /**
   * Saved content becomes searchable after asynchronous indexing. Runs the
   * search again until the card of `title` shows, up to `timeoutMs`; the
   * caller's assertion decides whether it showed.
   */
  async searchUntilShown(
    query: string,
    title: string,
    timeoutMs = 120_000,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await this.search(query);
      try {
        await this.card(title).waitFor({
          state: "visible",
          timeout: 8_000,
        });
        return;
      } catch {
        // Not indexed yet: search again.
      }
    }
  }

  async clearSearch(): Promise<void> {
    await this.searchField.fill("");
    await this.searchField.press("Enter");
  }

  /** Picks a search mode; "Search this page" shows only over an open page. */
  async chooseSearchMode(
    option: "Use text search" | "Use AI search" | "Ask AI" | "Search this page",
  ): Promise<void> {
    await this.searchModeSelect.click();
    await this.#screen
      .getByRole("option", { name: option, exact: true })
      .click();
  }

  /** The sort button, named by the current sort ("Sort by Best", ...). */
  get sortButton(): Locator {
    return this.#screen.getByRole("button", { name: /^Sort by / });
  }

  /** One choice in the open sort menu. */
  sortChoice(order: "Newest" | "Oldest"): Locator {
    return this.#screen
      .getByRole("menu", { name: "Sort results", exact: true })
      .getByRole("menuitemradio", { name: order, exact: true });
  }

  async sortBy(order: "Newest" | "Oldest"): Promise<void> {
    await this.sortButton.click();
    await this.sortChoice(order).click();
  }

  /** The layout switch, named by the layout it switches to. */
  layoutButton(target: "Grid" | "List"): Locator {
    return this.#screen.getByRole("button", { name: target, exact: true });
  }

  /** Scrolls to the last card, where the list loads its next page. */
  async scrollToEndOfResults(): Promise<void> {
    await this.cards.last().scrollIntoView();
  }

  async scrollToStartOfResults(): Promise<void> {
    await this.cards.first().scrollIntoView();
    await this.searchField.scrollIntoView();
  }

  async hoverCard(title: string): Promise<void> {
    await this.card(title).hover();
  }

  async openCardActions(title: string): Promise<void> {
    await this.hoverCard(title);
    await this.cardActionsButton(title).click();
  }

  async chooseCardAction(title: string, action: string): Promise<void> {
    await this.openCardActions(title);
    await this.menuItem(action).click();
  }

  /** A tag shown on a card, by its name. */
  cardTag(title: string, tagName: string): Locator {
    return this.card(title).getByText(tagName, { exact: true });
  }

  /** The notes button of a card: "Add Notes", or "View Notes" when it has notes. */
  cardNotesButton(title: string): Locator {
    return this.card(title).getByRole("button", {
      name: /^(Add|View) Notes$/,
    });
  }

  /** Opens the notes sidebar of a card from its notes button. */
  async openCardNotes(title: string): Promise<void> {
    await this.hoverCard(title);
    await this.cardNotesButton(title).click();
  }

  async selectCard(title: string): Promise<void> {
    await this.hoverCard(title);
    await this.cardSelectButton(title).click();
  }

  async openCard(title: string): Promise<void> {
    await this.card(title).click();
  }

  /** A button in an open dialog, such as a confirmation's "Delete". */
  dialogButton(name: string | RegExp): Locator {
    return this.#screen
      .getByRole("alertdialog")
      .or(this.#screen.getByRole("dialog"))
      .getByRole("button", { name, exact: typeof name === "string" });
  }

  /** The selection bar button, named by the number of selected items. */
  selectionButton(count: number): Locator {
    return this.#screen.getByRole("button", {
      name: String(count),
      exact: true,
    });
  }

  get selectionActionsMenu(): Locator {
    return this.#screen.getByRole("menu", {
      name: "Selection actions",
      exact: true,
    });
  }

  async chooseSelectionAction(
    count: number,
    action:
      | "Show selected"
      | "Copy"
      | "Add Tags"
      | "Add to AI"
      | "Delete"
      | "Clear Selection",
  ): Promise<void> {
    await this.selectionButton(count).click();
    await this.selectionActionsMenu
      .getByRole("menuitem", { name: action, exact: true })
      .click();
  }

  notification(text: string | RegExp): Locator {
    return this.#screen
      .getByRole("region", { name: "Notifications" })
      .getByText(text, { exact: true });
  }

  /** The confirmation that a delete asks for, such as "Delete items". */
  get deleteConfirmation(): Locator {
    return this.#screen.getByRole("alertdialog");
  }

  async confirmDelete(): Promise<void> {
    await this.dialogButton(/^Delete/).click();
  }

  /** Confirms a "Confirm action" dialog, such as deleting a view. */
  async confirmAction(): Promise<void> {
    await this.dialogButton("Confirm").click();
  }

  async cancelDelete(): Promise<void> {
    await this.dialogButton("Cancel").click();
  }

  dialogText(text: string | RegExp): Locator {
    return this.#screen
      .getByRole("alertdialog")
      .or(this.#screen.getByRole("dialog"))
      .getByText(text);
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
