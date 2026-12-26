import type { WebApp } from "@e2e-dev/web";
import type { Locator, Screen } from "e2e";

type Queries = Pick<Screen, "getByRole" | "getByText">;

/**
 * The views list of the dashboard sidebar and the "Share "<view>"" dialog
 * that a view's row menu opens.
 */
export class ViewShareDialogPageObject {
  readonly #app: WebApp;
  readonly #screen: Queries;

  /** `screen` is the whole page, or the in-page UI of the extension. */
  constructor(app: WebApp, screen: Queries) {
    this.#app = app;
    this.#screen = screen;
  }

  /** Opens a view by its address, as a shared link does. */
  async openView(viewId: string, query = ""): Promise<void> {
    await this.#app.open(`/views/${encodeURIComponent(viewId)}${query}`);
  }

  /** A message the opened view shows in place of its items. */
  viewMessage(text: RegExp): Locator {
    return this.#screen.getByText(text);
  }

  get openDialog(): Locator {
    return this.#screen.getByRole("dialog");
  }

  get viewsTreeItem(): Locator {
    return this.#screen.getByRole("treeitem", {
      name: "Views",
      exact: true,
    });
  }

  viewRow(title: string): Locator {
    return this.#screen.getByRole("treeitem", {
      name: new RegExp(`^${escapeRegExp(title)}\\b`),
    });
  }

  viewActionsButton(title: string): Locator {
    return this.#screen.getByRole("button", {
      name: `View actions for ${title}`,
      exact: true,
    });
  }

  /** Expands the sidebar views list unless it already shows its rows. */
  async showViews(): Promise<void> {
    await this.viewsTreeItem.waitFor({ state: "visible" });
    const expanded = await this.viewsTreeItem.getAttribute("aria-expanded");
    if (expanded !== "true") await this.viewsTreeItem.click();
  }

  /** Opens the share dialog of a view from the sidebar views list. */
  async openShareDialog(title: string): Promise<void> {
    await this.viewsTreeItem.waitFor({ state: "visible" });
    // The list remembers whether it was expanded and renders its rows
    // shortly after the header; a click on an expanded list closes it.
    const shown = await this.viewRow(title)
      .waitFor({ state: "visible", timeout: 8_000 })
      .then(
        () => true,
        () => false,
      );
    if (!shown) await this.viewsTreeItem.click();
    await this.#chooseShare(title);
  }

  /**
   * Opens the share dialog of a view after a page load. The toggle of the views
   * list appears when the views have loaded. Only then do the rows show whether
   * the list is open, and only then does the list react to a click.
   */
  async shareView(title: string): Promise<void> {
    const toggle = this.#screen.getByRole("button", {
      name: "Toggle Views",
      exact: true,
    });
    await this.viewsTreeItem.hover();
    await toggle.waitFor({ state: "visible" });
    if (!(await this.viewRow(title).isVisible())) await toggle.click();
    await this.#chooseShare(title);
  }

  async #chooseShare(title: string): Promise<void> {
    await this.viewRow(title).waitFor({ state: "visible" });
    // The row shows its actions button on hover; the list can re-render
    // right after it expands and hide it again, so hover and click again.
    for (let attempt = 1; ; attempt += 1) {
      await this.viewRow(title).hover();
      const opened = await this.viewActionsButton(title)
        .click({ timeout: 5_000 })
        .then(
          () => true,
          () => false,
        );
      if (opened) break;
      if (attempt === 3) {
        await this.viewRow(title).hover();
        await this.viewActionsButton(title).click();
        break;
      }
    }
    await this.#screen
      .getByRole("menuitem", { name: "Share", exact: true })
      .click();
  }

  dialogHeading(title: string): Locator {
    return this.#screen.getByRole("heading", {
      name: `Share "${title}"`,
      exact: true,
    });
  }

  async dialogEdges(): Promise<{ left: number; right: number } | null> {
    const box = await this.#screen
      .getByRole("dialog", { name: "Details", exact: true })
      .boundingBox();
    return box && { left: box.x, right: box.x + box.width };
  }

  get permissionSelect(): Locator {
    return this.#screen.getByRole("combobox", {
      name: "Sharing permission",
      exact: true,
    });
  }

  async choosePermission(
    label: "Read Access" | "Collaboration Access",
  ): Promise<void> {
    await this.permissionSelect.click();
    await this.#screen
      .getByRole("option", { name: label, exact: true })
      .click();
  }

  get createLinkButton(): Locator {
    return this.#screen.getByRole("button", {
      name: /^(Create Link|Copied Link)$/,
    });
  }

  get keylessSwitch(): Locator {
    return this.#screen.getByRole("switch", {
      name: "Open without a key",
      exact: true,
    });
  }

  get noLinksMessage(): Locator {
    return this.#screen.getByText("No active sharing links for this view.", {
      exact: true,
    });
  }

  message(text: string): Locator {
    return this.#screen.getByRole("status").filter({ hasText: text });
  }

  /** The address of each active sharing link, as the dialog lists it. */
  get linkAddresses(): Locator {
    return this.#screen.getByText(/\/views\/[^?\s]+\?invite=/);
  }

  get removeLinkButtons(): Locator {
    return this.#screen.getByRole("button", {
      name: "Remove link",
      exact: true,
    });
  }

  /** The "Confirm action" question that removing a link asks. */
  get removeConfirmation(): Locator {
    return this.#screen.getByRole("alertdialog", {
      name: "Confirm action",
      exact: true,
    });
  }

  async confirmRemoveLink(): Promise<void> {
    await this.removeConfirmation
      .getByRole("button", { name: "Confirm", exact: true })
      .click();
  }

  async cancelRemoveLink(): Promise<void> {
    await this.removeConfirmation
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
  }

  get closeButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Close sharing modal",
      exact: true,
    });
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
