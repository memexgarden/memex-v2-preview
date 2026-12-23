import type { Locator, Screen } from "e2e";

/** The "Prompt templates" list under the Ask composer, and its editor. */
export class PromptTemplatesPageObject {
  readonly #screen: Screen;

  constructor(screen: Screen) {
    this.#screen = screen;
  }

  get list(): Locator {
    return this.#screen.getByRole("tree", {
      name: "Prompt templates",
      exact: true,
    });
  }

  /** A template row, by its title. */
  template(title: string): Locator {
    return this.list.getByRole("treeitem", {
      name: new RegExp(`^${escapeRegExp(title)}(?:\\s|$)`),
    });
  }

  get addButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Add template",
      exact: true,
    });
  }

  /** The template editor popover (it has no name of its own). */
  get editor(): Locator {
    return this.#screen.getByRole("dialog").filter({
      has: this.#screen.getByRole("textbox", { name: "Title" }),
    });
  }

  get titleField(): Locator {
    return this.editor.getByRole("textbox", { name: "Title", exact: true });
  }

  /** The editor's prompt field (the shared editor is named "Chat message"). */
  get promptField(): Locator {
    return this.editor.getByRole("textbox", {
      name: "Chat message",
      exact: true,
    });
  }

  get referencePicker(): Locator {
    return this.#screen.getByRole("dialog", { name: "Select content" });
  }

  referenceOption(title: string): Locator {
    return this.referencePicker.getByRole("article", {
      name: title,
      exact: true,
    });
  }

  referenceMode(title: string): Locator {
    return this.referenceOption(title).getByRole("combobox", {
      name: "Reference content",
      exact: true,
    });
  }

  async tabToReferenceMode(title: string): Promise<void> {
    await this.referenceOption(title)
      .getByRole("button", { name: "Collapse result card" })
      .press("Tab");
  }

  async selectReference(title: string): Promise<void> {
    await this.referenceOption(title).getByText(title).click();
  }

  async scrollToReferenceMode(title: string): Promise<void> {
    await this.referenceMode(title).hover();
  }

  async selectScrolledReference(title: string): Promise<void> {
    await this.referenceOption(title).click();
  }

  async searchReferences(query: string): Promise<void> {
    await this.promptField.fill(`@${query}`);
  }

  async setReferenceMode(
    title: string,
    mode: "Add relevant chunks" | "Add full summary",
  ): Promise<void> {
    await this.referenceMode(title).click({ timeout: 10_000 });
    await this.#screen.getByRole("option", { name: mode, exact: true }).click();
  }

  async chooseFullSummary(query: string, title: string): Promise<void> {
    await this.searchReferences(query);
    await this.setReferenceMode(title, "Add full summary");
    // The first click expands the card. Its center plays the video.
    await this.referenceOption(title).getByText(title).click();
  }

  referenceError(title: string): Locator {
    return this.referenceOption(title).getByRole("alert");
  }

  referenceTag(title: string, tagName: string): Locator {
    return this.referenceOption(title).getByText(tagName, { exact: true });
  }

  get referenceErrors(): Locator {
    return this.referencePicker.getByRole("alert");
  }

  get saveButton(): Locator {
    return this.editor.getByRole("button", { name: "Save", exact: true });
  }

  get cancelButton(): Locator {
    return this.editor.getByRole("button", { name: "Cancel", exact: true });
  }

  /** The row's edit button; it shows while the pointer is on the row. */
  editButton(title: string): Locator {
    return this.template(title).getByRole("button", {
      name: "Edit prompt template",
      exact: true,
    });
  }

  async fillEditor(title: string, prompt: string): Promise<void> {
    await this.titleField.fill(title);
    await this.promptField.click();
    await this.promptField.pressSequentially(prompt);
  }

  async create(title: string, prompt: string): Promise<void> {
    await this.addButton.click();
    await this.fillEditor(title, prompt);
    await this.saveButton.click();
  }

  async openEditor(title: string): Promise<void> {
    await this.template(title).hover();
    await this.editButton(title).click();
  }

  /** Clicking a row puts its prompt into the composer. */
  async apply(title: string): Promise<void> {
    await this.template(title).click();
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
