import type { Locator } from "e2e";

/**
 * The tag picker the extension's "Add Tags" action (or Alt+T) opens over a
 * website, inside the in-page UI. Same component as the web app's picker
 * (`tag-picker-page-object.ts`), but scoped to the extension's shadow root,
 * so build it on `extension.inPage(browser)`. Locates by role and name only;
 * never asserts.
 */
export class ExtensionTagPickerPageObject {
  readonly picker: Locator;
  readonly searchField: Locator;

  constructor(readonly inPage: Locator) {
    this.picker = inPage.getByRole("dialog").filter({
      hasText: /Last Used/,
    });
    this.searchField = inPage.getByRole("textbox", {
      name: "Search or add tags",
      exact: true,
    });
  }

  /** The option that creates a tag with this name. */
  createTagOption(name: string): Locator {
    return this.inPage.getByRole("treeitem", {
      name: `Create Tag "${name}"`,
      exact: true,
    });
  }

  /** The row of an existing tag, selected or not. */
  tag(name: string): Locator {
    return this.inPage.getByRole("treeitem", {
      name: new RegExp(`^${escapeRegExp(name)}( Selected)?$`),
    });
  }

  /** The row of a tag the page carries. */
  selectedTag(name: string): Locator {
    return this.inPage.getByRole("treeitem", {
      name: `${name} Selected`,
      exact: true,
    });
  }

  /** Types a new tag name and creates it with Enter. */
  async createTag(name: string): Promise<void> {
    await this.searchField.fill(name);
    await this.createTagOption(name).waitFor({ state: "visible" });
    await this.searchField.press("Enter");
  }

  /** Searches for an existing tag and picks it. */
  async pickTag(name: string): Promise<void> {
    await this.searchField.fill(name);
    await this.tag(name).tap();
  }

  /** Chooses an entry of a tag's row menu, such as "Add Rule". */
  async chooseAction(tagName: string, action: string): Promise<void> {
    await this.tag(tagName).hover();
    await this.inPage
      .getByRole("button", {
        name: `Tag actions for "${tagName}"`,
        exact: true,
      })
      .click();
    await this.inPage
      .getByRole("menuitem", { name: action, exact: true })
      .click();
  }

  async close(): Promise<void> {
    await this.searchField.press("Escape");
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
