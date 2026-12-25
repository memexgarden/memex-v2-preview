import type { WebApp } from "@e2e-dev/web";
import type { Locator, Screen } from "e2e";

/**
 * The dashboard's Add content flows: the Add menu, the "Add URL(s)" dialog,
 * the "Add PDFs and images" file picker, and the library cards these flows
 * create.
 */
export class AddContentPageObject {
  readonly #app: WebApp;
  readonly #screen: Screen;

  constructor(app: WebApp, screen: Screen) {
    this.#app = app;
    this.#screen = screen;
  }

  async goto(): Promise<void> {
    await this.#app.open("/dashboard");
  }

  /** The Add button in the dashboard's action bar. */
  get addMenuButton(): Locator {
    return this.#screen
      .getByRole("navigation", { name: "Dashboard actions", exact: true })
      .getByRole("button", { name: "Add content", exact: true });
  }

  get emptyLibraryMessage(): Locator {
    return this.#screen.getByText(
      "Bulk import or drag & drop files into here.",
      { exact: true },
    );
  }

  get addUrlsMenuItem(): Locator {
    return this.#screen.getByRole("menuitem", {
      name: "Add URL(s)",
      exact: true,
    });
  }

  get addFilesMenuItem(): Locator {
    return this.#screen.getByRole("menuitem", {
      name: "Add PDFs and images",
      exact: true,
    });
  }

  get urlsField(): Locator {
    return this.#screen.getByRole("textbox", {
      name: "URLs to import",
      exact: true,
    });
  }

  get importButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Import URLs",
      exact: true,
    });
  }

  /** The dashboard search field, which also takes pasted links. */
  get searchField(): Locator {
    return this.#screen.getByRole("textbox", {
      name: "Search",
      exact: true,
    });
  }

  /** Types into the search field and presses Enter. */
  async submitInSearchField(text: string): Promise<void> {
    await this.searchField.fill(text);
    await this.searchField.press("Enter");
  }

  /** Opens the tag picker for the links being added. */
  get selectTagsButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Select Tags",
      exact: true,
    });
  }

  /** Picks an existing tag for the links being added. */
  async pickTag(name: string): Promise<void> {
    await this.selectTagsButton.click();
    await this.tagPicker
      .getByRole("textbox", { name: "Search or add tags", exact: true })
      .fill(name);
    await this.tagPicker.getByRole("treeitem", { name, exact: true }).click();
    await this.tagPicker
      .getByRole("button", { name: "Close tag picker", exact: true })
      .click();
  }

  /** The Add URL(s) dialog, a bottom sheet in the phone layout. */
  get addUrlsDialog(): Locator {
    return this.#screen.getByRole("dialog", {
      name: "Add content",
      exact: true,
    });
  }

  /** A tag chosen for the links being added. */
  chosenTag(name: string): Locator {
    return this.addUrlsDialog.getByRole("button", { name, exact: true });
  }

  /** Finds a tag in the open tag picker and picks it. The picker stays open. */
  async chooseTagInPicker(name: string): Promise<void> {
    await this.tagPicker
      .getByRole("textbox", { name: "Search or add tags", exact: true })
      .fill(name);
    await this.tagPicker.getByRole("treeitem", { name, exact: true }).click();
  }

  /** The tag picker of the Add URL(s) dialog. */
  get tagPicker(): Locator {
    return this.#screen.getByRole("dialog", {
      name: "Assign tags to imported content",
      exact: true,
    });
  }

  /** The Add files overlay that the file picker opens from. */
  get filesDialog(): Locator {
    return this.#screen.getByRole("dialog", {
      name: "Add files",
      exact: true,
    });
  }

  /** The (visually hidden) file input of the Add files overlay. */
  get filePicker(): Locator {
    return this.#screen.getByLabel("Choose PDF or image files", {
      exact: true,
    });
  }

  /**
   * The accessible description of the Add button: the app's text below
   * while a finished import shows and the next press only hides its
   * summary, else null.
   */
  async addMenuButtonDescription(): Promise<string | null> {
    return this.addMenuButton.getAttribute("aria-description");
  }

  /** What the Add button tells assistive tech while a finished import shows. */
  readonly finishedImportDescription =
    "Imports finished. Press to hide the import summary, then press again to add content.";

  /**
   * Opens the Add menu. While the Add button announces a finished import,
   * its first press only hides that import's summary, so it is pressed once
   * to dismiss and once to open.
   */
  async openAddMenu(): Promise<void> {
    if (
      (await this.addMenuButtonDescription()) === this.finishedImportDescription
    ) {
      await this.addMenuButton.click();
    }
    await this.addMenuButton.click();
    try {
      await this.addUrlsMenuItem.waitFor({ state: "visible", timeout: 5_000 });
    } catch {
      // An import finished just before the press, which then only hid its
      // summary.
      await this.addMenuButton.click();
      await this.addUrlsMenuItem.waitFor({ state: "visible" });
    }
  }

  async openAddUrls(): Promise<void> {
    await this.openAddMenu();
    await this.addUrlsMenuItem.click();
  }

  /** Opens the dialog, types the links and presses Import. */
  async importUrls(text: string): Promise<void> {
    await this.openAddUrls();
    await this.urlsField.fill(text);
    await this.importButton.click();
  }

  async openAutoTagging(): Promise<void> {
    await this.openAddMenu();
    await this.#screen
      .getByRole("menuitem", { name: "Auto-Tagging rule", exact: true })
      .click();
  }

  async openAddFiles(): Promise<void> {
    await this.openAddMenu();
    await this.addFilesMenuItem.click();
  }

  /** Chooses files from disk in the Add files overlay. */
  async uploadFiles(paths: readonly string[]): Promise<void> {
    await this.openAddFiles();
    await this.filePicker.setInputFiles(paths);
  }

  failedImportCard(url: string): Locator {
    return this.#screen.getByRole("article").filter({ hasText: url });
  }

  async cancelFailedImport(url: string): Promise<void> {
    await this.failedImportCard(url)
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
  }

  async retryFailedImport(url: string): Promise<void> {
    await this.failedImportCard(url)
      .getByRole("button", { name: "Retry", exact: true })
      .click();
  }

  /** Every library card title that reads exactly `title`. */
  cardTitles(title: string): Locator {
    return this.#screen.getByText(title, { exact: true });
  }

  /** A library card, named by its title. */
  card(title: string): Locator {
    return this.#screen.getByRole("article", { name: title, exact: true });
  }

  /** A tag shown on a library card. */
  cardTag(title: string, tag: string): Locator {
    return this.card(title).getByRole("button", { name: tag, exact: true });
  }

  /** The picture of an image card, named by the uploaded file. */
  cardImage(name: string): Locator {
    return this.#screen.getByRole("img", { name, exact: true });
  }

  /** The status shown on a card whose processing failed. */
  get indexingFailedLabel(): Locator {
    return this.#screen.getByText("Indexing failed", { exact: true });
  }

  uploadError(message: string): Locator {
    return this.#screen.getByRole("dialog", { name: message, exact: true });
  }

  /** Text anywhere on the dashboard, such as a card title. */
  text(value: string | RegExp): Locator {
    return this.#screen.getByText(value).first();
  }

  /** Hovers the Add button, which shows the summary of the last import. */
  async showImportSummary(): Promise<void> {
    await this.addMenuButton.hover();
  }

  /** "<n> saved · <m> failed" in the import summary. */
  importSummary(saved: number, failed: number): Locator {
    return this.#screen.getByText(`${saved} saved · ${failed} failed`, {
      exact: true,
    });
  }

  /** The title of the import summary while more than one import runs. */
  importsRunning(count: number): Locator {
    return this.#screen.getByText(`${count} imports running`, { exact: true });
  }

  get importsFinished(): Locator {
    return this.#screen.getByText("Imports finished", { exact: true });
  }

  /** The toolbar button "Failed saves: <n>". */
  get failedSavesButton(): Locator {
    return this.#screen.getByRole("button", { name: /^Failed saves: \d+$/ });
  }

  failedSavesCount(count: number): Locator {
    return this.#screen.getByRole("button", {
      name: `Failed saves: ${count}`,
      exact: true,
    });
  }

  /** The toolbar button shown when the Failed saves list could not be read. */
  get failedSavesLoadFailedButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Failed saves could not be loaded",
      exact: true,
    });
  }

  /** The error the Failed saves popover shows when its list could not be read. */
  get failedSavesLoadError(): Locator {
    return this.#screen
      .getByRole("dialog")
      .getByRole("alert")
      .filter({ hasText: "The failed saves could not be loaded." });
  }

  get failedSavesList(): Locator {
    return this.#screen.getByRole("list", {
      name: "Failed saves",
      exact: true,
    });
  }

  /** One entry of the Failed saves list, by its link. */
  failedSave(url: string): Locator {
    return this.failedSavesList.getByRole("listitem").filter({ hasText: url });
  }

  async openFailedSaves(): Promise<void> {
    await this.failedSavesButton.click();
  }

  async retryFailedSave(url: string): Promise<void> {
    await this.failedSave(url).hover();
    await this.failedSave(url)
      .getByRole("button", { name: "Retry", exact: true })
      .click();
  }

  async deleteFailedSave(url: string): Promise<void> {
    await this.failedSave(url).hover();
    await this.failedSave(url)
      .getByRole("button", { name: "Delete", exact: true })
      .click();
  }
}
