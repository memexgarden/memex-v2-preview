import type { WebApp } from "@e2e-dev/web";
import type { Locator, Screen } from "e2e";

/**
 * The dashboard's filter sidebar: My Library, the Views list and its "Add
 * view" button, and the Filters folders (Time Range, Content Types, Domains,
 * Tags).
 */
export class FilterSidebarPageObject {
  readonly #screen: Pick<Screen, "getByRole" | "getByText">;

  /** `screen` is the whole page, or the in-page UI of the extension. */
  constructor(_app: WebApp, screen: Pick<Screen, "getByRole" | "getByText">) {
    this.#screen = screen;
  }

  get myLibraryRow(): Locator {
    return this.#screen.getByRole("treeitem", {
      name: "My Library",
      exact: true,
    });
  }

  get toggleViewsButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Toggle Views",
      exact: true,
    });
  }

  get addViewButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Add view",
      exact: true,
    });
  }

  get addFirstViewButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Add your first View",
      exact: true,
    });
  }

  /** A row in the Views list, by the view's title. */
  viewRow(title: string): Locator {
    const t = escapeRegExp(title);
    return this.#screen.getByRole("treeitem", {
      // A row with tag rules can expand; hovered or selected rows add
      // their actions and "Selected".
      name: new RegExp(
        `^(?:(?:Expand|Collapse) view "${t}" )?${t}(?: View actions for ${t})?(?: Selected)?$`,
      ),
    });
  }

  viewActionsButton(title: string): Locator {
    return this.#screen.getByRole("button", {
      name: `View actions for ${title}`,
      exact: true,
    });
  }

  /** Opens a view's row menu and picks an item such as "Edit". */
  async chooseViewAction(title: string, action: string): Promise<void> {
    await this.openViews();
    // The list can still shift right after it expands, which moves the
    // row from under the pointer; hover and click again until it opens.
    const menuItem = this.#screen.getByRole("menuitem", {
      name: action,
      exact: true,
    });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await this.viewRow(title).hover();
        await this.viewActionsButton(title).click({ timeout: 2_000 });
        await menuItem.waitFor({ state: "visible", timeout: 2_000 });
        break;
      } catch {
        // Try again.
      }
    }
    await menuItem.click();
  }

  /** Opens the filters, which start closed only at a phone width. */
  async openFilters(): Promise<void> {
    const open = this.#screen.getByRole("button", {
      name: "Open filters",
      exact: true,
    });
    const tree = this.#screen.getByRole("tree", {
      name: "Filters",
      exact: true,
    });
    await open.or(tree).first().waitFor({ state: "visible" });
    if (await open.isVisible()) await open.click();
    await tree.waitFor({ state: "visible" });
  }

  /** Expands a Filters folder such as "Tags" or "Content Types". */
  async expandFilter(
    folder:
      | "Time Range"
      | "Content Types"
      | "Domains"
      | "Associated Named Entities"
      | "Tags",
  ): Promise<void> {
    const expand = this.#screen.getByRole("button", {
      name: `Expand folder "${folder}"`,
      exact: true,
    });
    const collapse = this.#screen.getByRole("button", {
      name: `Collapse folder "${folder}"`,
      exact: true,
    });
    // The folders can render after the results do.
    await expand.or(collapse).waitFor({ state: "visible" });
    if (await expand.isVisible()) await expand.click();
  }

  /** A row inside an expanded Filters folder, such as a tag's name. */
  filterRow(name: string): Locator {
    return this.#screen
      .getByRole("tree", { name: "Filters", exact: true })
      .getByRole("treeitem", { name: new RegExp(escapeRegExp(name)) });
  }

  /**
   * A type toggle in the expanded Content Types folder, such as "PDFs". Its
   * name gains "Include " or "Exclude " while that filter is on.
   */
  contentTypeButton(label: string): Locator {
    return this.#screen.getByRole("button", {
      name: new RegExp(`^(?:Include |Exclude )?${escapeRegExp(label)}$`),
    });
  }

  get domainSearchField(): Locator {
    return this.#screen.getByRole("textbox", {
      name: "Search domains",
      exact: true,
    });
  }

  domainRow(domain: string): Locator {
    return this.#screen
      .getByRole("tree", { name: "Domains", exact: true })
      .getByRole("treeitem", { name: new RegExp(escapeRegExp(domain)) });
  }

  get clearDomainsButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Clear domains",
      exact: true,
    });
  }

  get entitySearchField(): Locator {
    return this.#screen.getByRole("textbox", {
      name: "Search entities",
      exact: true,
    });
  }

  get noEntitiesMessage(): Locator {
    return this.#screen.getByText("No matching entities", { exact: true });
  }

  /** The relative time range button, named by the current range. */
  get timeRangeButton(): Locator {
    return this.#screen.getByRole("button", {
      name: /^(All time|Today|Last 7 days|Last 30 days|Last 48 hours|Last month|Last year|Last .+)$/,
    });
  }

  async chooseTimeRange(
    range:
      | "All time"
      | "Today"
      | "Last 7 days"
      | "Last 30 days"
      | "Last 48 hours"
      | "Last month"
      | "Last year",
  ): Promise<void> {
    const menu = this.#screen.getByRole("menu", {
      name: "Relative time range",
      exact: true,
    });
    // The menu can stay open after a choice.
    if (!(await menu.isVisible())) await this.timeRangeButton.click();
    await menu.getByRole("menuitem", { name: range, exact: true }).click();
  }

  /** The month grid of the open "From" or "Until" calendar. */
  get calendarGrid(): Locator {
    return this.#screen.getByRole("grid");
  }

  get openFromCalendarButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Open From calendar",
      exact: true,
    });
  }

  async pickToday(): Promise<void> {
    await this.#screen
      .getByRole("button", { name: "Today", exact: true })
      .click();
  }

  /** Whether the open calendar's popup is wide enough for every weekday. */
  async calendarFitsItsPopup(): Promise<boolean> {
    const popup = await this.#screen
      .getByRole("dialog")
      .filter({ has: this.calendarGrid })
      .boundingBox();
    const grid = await this.calendarGrid.boundingBox();
    if (!popup || !grid) return false;
    return grid.x >= popup.x && grid.x + grid.width <= popup.x + popup.width;
  }

  /** The custom range's start date field in the expanded Time Range folder. */
  get fromField(): Locator {
    return this.#screen.getByRole("textbox", { name: "From", exact: true });
  }

  /** The custom range's end date field in the expanded Time Range folder. */
  get untilField(): Locator {
    return this.#screen.getByRole("textbox", { name: "Until", exact: true });
  }

  /** Text shown in the filter sidebar, such as a range error. */
  text(value: string): Locator {
    return this.#screen.getByText(value, { exact: true });
  }

  /** A tag in the expanded Tags folder. */
  tagRow(name: string): Locator {
    return this.filterRow(name);
  }

  /** The tag match mode button ("All", "Any", "Not all", "Not Any"). */
  get tagFilterModeButton(): Locator {
    return this.#screen.getByRole("button", { name: /^Tag filter mode: / });
  }

  /** The mode button shows while the pointer is over the Tags folder row. */
  async showTagFilterMode(): Promise<void> {
    await this.#screen
      .getByRole("button", {
        name: 'Collapse folder "Tags"',
        exact: true,
      })
      .hover();
  }

  /** Switches the tag match mode to the next one. */
  async switchTagFilterMode(): Promise<void> {
    await this.showTagFilterMode();
    await this.tagFilterModeButton.click();
  }

  /** The list of views under the Views row, shown while it is expanded. */
  get viewList(): Locator {
    return this.#screen
      .getByRole("tree", { name: "Views", exact: true })
      .nth(1);
  }

  /** Expands the Views row unless its list already shows. */
  async openViews(): Promise<void> {
    // The list shows on its own once views have loaded; only an account
    // without a shown list needs the row clicked.
    try {
      await this.viewList.waitFor({ state: "visible", timeout: 4_000 });
      return;
    } catch {
      // Not shown: expand it below.
    }
    await this.#screen
      .getByRole("treeitem", { name: /(?:^| )Views(?: |$)/ })
      .first()
      .click();
  }

  /** "Add view" shows while the pointer is over the Views row. */
  async startNewView(): Promise<void> {
    await this.openViews();
    await this.#screen
      .getByRole("treeitem", { name: /(?:^| )Views(?: |$)/ })
      .first()
      .hover();
    await this.addViewButton.click();
  }

  async selectView(title: string): Promise<void> {
    await this.openViews();
    await this.viewRow(title).click();
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
