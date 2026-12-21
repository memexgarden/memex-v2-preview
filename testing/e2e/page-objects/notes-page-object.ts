import type { WebApp } from "@e2e-dev/web";
import type { Locator, Screen } from "e2e";

export class NotesPageObject {
  readonly #app: WebApp;
  readonly #screen: Screen;

  constructor(app: WebApp, screen: Screen) {
    this.#app = app;
    this.#screen = screen;
  }

  async goto(address = "/notes"): Promise<void> {
    await this.#app.open(address);
  }

  get notesLink(): Locator {
    return this.#screen
      .getByRole("navigation", { name: "Main navigation", exact: true })
      .getByRole("link", { name: "Notes", exact: true });
  }

  get heading(): Locator {
    return this.#screen.getByRole("heading", {
      name: "Notes",
      level: 1,
      exact: true,
    });
  }

  get formHeading(): Locator {
    return this.#screen.getByRole("heading", {
      name: "Add a note",
      level: 2,
      exact: true,
    });
  }

  get editHeading(): Locator {
    return this.#screen.getByRole("heading", {
      name: "Edit note",
      level: 1,
      exact: true,
    });
  }

  get loadingNotes(): Locator {
    return this.#screen.getByRole("status", {
      name: "Loading your notes…",
      exact: true,
    });
  }

  noteListItem(title: string): Locator {
    return this.#screen
      .getByRole("list", { name: "Your notes", exact: true })
      .getByRole("listitem")
      .filter({ hasText: title });
  }

  get titleField(): Locator {
    return this.#screen.getByRole("textbox", { name: "Title", exact: true });
  }

  get bodyField(): Locator {
    return this.#screen.getByRole("textbox", { name: "Note", exact: true });
  }

  get saveError(): Locator {
    return this.#screen.getByRole("alert");
  }

  get saveFailureToast(): Locator {
    return this.#screen.getByRole("dialog", {
      name: "The note could not be saved",
      exact: true,
    });
  }

  async addNote(title: string, body = ""): Promise<void> {
    await this.titleField.fill(title);
    await this.bodyField.fill(body);
    await this.#screen
      .getByRole("button", { name: "Add note", exact: true })
      .click();
    await this.noteListItem(title).waitFor();
  }

  get emptyList(): Locator {
    return this.#screen.getByText("You have no notes yet.", { exact: true });
  }

  async deleteNote(title: string): Promise<void> {
    await this.noteListItem(title)
      .getByRole("button", { name: "Delete", exact: true })
      .click();
  }

  async editNote(title: string): Promise<void> {
    await this.noteListItem(title)
      .getByRole("link", { name: "Edit", exact: true })
      .click();
    await this.heading.waitFor({ state: "hidden" });
  }

  async saveNote(title: string, body?: string): Promise<void> {
    await this.titleField.fill(title);
    if (body !== undefined) {
      await this.bodyField.fill(body);
    }
    await this.#screen
      .getByRole("button", { name: "Save", exact: true })
      .click();
  }

  async cancelEdit(): Promise<void> {
    await this.#screen
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await this.heading.waitFor();
  }

  async openNotesList(): Promise<void> {
    await this.notesLink.click();
    await this.heading.waitFor();
  }

  async topOf(target: Locator): Promise<number | null> {
    const box = await target.boundingBox();
    return box?.y ?? null;
  }
}
