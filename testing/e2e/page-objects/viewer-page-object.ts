import type { Browser, WebApp } from "@e2e-dev/web";
import type { Locator, Screen } from "e2e";
import { PHONE_VIEWPORT } from "./phone-dashboard-page-object.ts";

/** The Memex reader at /read/<contentId>: web pages, PDFs and videos. */
export class ViewerPageObject {
  readonly #app: WebApp;
  readonly #screen: Screen;
  readonly #browser: Browser | undefined;

  /** Pass `browser` to read inside the saved document's frame. */
  constructor(app: WebApp, screen: Screen, browser?: Browser) {
    this.#app = app;
    this.#screen = screen;
    this.#browser = browser;
  }

  async open(contentId: string): Promise<void> {
    await this.#app.open(`/read/${encodeURIComponent(contentId)}`);
  }

  /**
   * Whether the browser leaves the page without a question. The reader shows a
   * save at once, but asks before it leaves until the server has answered.
   */
  async canLeave(): Promise<boolean> {
    if (!this.#browser) {
      throw new Error("ViewerPageObject needs the browser to leave the page.");
    }
    return this.#browser.evaluate(() =>
      window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    );
  }

  /**
   * Opens a link that can be new to the library, at the address of the phone
   * dashboard's reader. The reader saves a link that the library does not have.
   */
  async openLink(
    url: string,
    options: { contentId?: string } = {},
  ): Promise<void> {
    const search = new URLSearchParams({ mobileViewer: "1", url, ...options });
    await this.#app.open(`/dashboard?${search}`);
  }

  get backButton(): Locator {
    return this.#screen.getByRole("button", { name: "Back", exact: true });
  }

  /**
   * The title under a video in the phone reader. The desktop reader shows the
   * title only in the browser tab: check that with `toHaveTitle`.
   */
  title(title: string): Locator {
    return this.#screen.getByText(title, { exact: true }).first();
  }

  get openOriginalLink(): Locator {
    return this.#screen.getByRole("link", {
      name: "Open original",
      exact: true,
    });
  }

  /**
   * Text of the saved document. The reader shows it in a frame named
   * "Document content"; frames need a selector, so this one names the
   * frame by that accessible name.
   */
  documentText(text: string): Locator {
    if (!this.#browser) {
      throw new Error(
        "ViewerPageObject needs the browser to read the document.",
      );
    }
    return this.#browser
      .frameLocator('iframe[aria-label="Document content"]')
      .getByText(text, { exact: true })
      .first();
  }

  /** Shown for an id with no content, or content the user may not see. */
  get notFoundMessage(): Locator {
    return this.#screen.getByText(
      "Viewer content was not found or is not accessible for the current user",
      { exact: true },
    );
  }

  /** The page before the reader knows what a link opens. */
  get loadingPage(): Locator {
    return this.#screen.getByRole("status", { name: "Loading", exact: true });
  }

  /** Shown when a read of the link failed. Its other button is `backButton`. */
  get linkFailure(): Locator {
    return this.#screen.getByText("Could not open this link", { exact: true });
  }

  /** Its name is "Try again Loading" while the retry runs. */
  get tryAgainButton(): Locator {
    return this.#screen.getByRole("button", { name: /^Try again\b/ });
  }

  get noteEditor(): Locator {
    return this.#screen.getByRole("textbox", {
      name: "Note editor",
      exact: true,
    });
  }

  get noNotesYet(): Locator {
    return this.#screen.getByText("No notes yet", { exact: true });
  }

  /** Shown while the open document is not in the library. */
  get savePageButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Save page",
      exact: true,
    });
  }

  /** Takes the place of "Save page" when the library has the document. */
  get savedButton(): Locator {
    return this.#screen.getByRole("button", { name: "Saved", exact: true });
  }

  // PDF reader

  /** Shown when the reader needs the PDF file from the user's disk. */
  get choosePdfFileButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Choose PDF File",
      exact: true,
    });
  }

  async choosePdfFile(path: string): Promise<void> {
    await this.choosePdfFileButton.setInputFiles(path);
  }

  get nextPageButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Next Page",
      exact: true,
    });
  }

  get previousPageButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Previous Page",
      exact: true,
    });
  }

  /**
   * Drags over the PDF page in view, from a point near its left edge to one
   * near its right edge. `height` is the part of the document above the line.
   */
  async dragOverPdfText(height: number): Promise<void> {
    if (!this.#browser) throw new Error("Missing reader browser");
    const box = await this.documentRegion.boundingBox();
    if (!box) throw new Error("The PDF is not on the screen.");
    const y = box.y + box.height * height;
    const { mouse } = this.#browser;
    await mouse.move(box.x + box.width * 0.35, y);
    await mouse.down();
    await mouse.move(box.x + box.width * 0.5, y + 2);
    await mouse.move(box.x + box.width * 0.65, y + 2);
    await mouse.up();
  }

  /** The action of the menu beside selected PDF text. */
  get highlightAction(): Locator {
    return this.documentRegion.getByRole("button", {
      name: "Highlight",
      exact: true,
    });
  }

  /**
   * The page field under the PDF, which shows the page in view. EmbedPDF
   * gives it no name; it is the reader's only text field.
   */
  get pdfPageField(): Locator {
    return this.documentRegion.getByRole("textbox");
  }

  /** "<n>" next to the page field: the number of pages. */
  pageCount(count: number): Locator {
    return this.#screen.getByText(String(count), { exact: true });
  }

  /** The zoom button, which reads the zoom level, such as "139%". */
  get zoomControlsButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Open PDF zoom controls",
      exact: true,
    });
  }

  get zoomInButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Zoom in PDF",
      exact: true,
    });
  }

  get zoomOutButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Zoom out PDF",
      exact: true,
    });
  }

  get zoomPercentageField(): Locator {
    return this.#screen.getByRole("textbox", {
      name: "PDF zoom percentage",
      exact: true,
    });
  }

  /** The main document surface column of the reader. */
  get documentRegion(): Locator {
    return this.#screen.getByRole("main");
  }

  // Phone layout (shared phone frame: top bar, bottom bar, route/tools/more sheets)

  /**
   * Opens the reader in its phone layout, as the mobile app's WebView
   * shows it: a phone-sized viewport and `?mobilePreview=1` (a desktop
   * browser has no touch; see PhoneDashboardPageObject).
   */
  async openOnPhone(contentId: string): Promise<void> {
    if (!this.#browser) {
      throw new Error("ViewerPageObject needs the browser to resize.");
    }
    await this.#browser.setViewport(PHONE_VIEWPORT);
    await this.#app.open(
      `/read/${encodeURIComponent(contentId)}?mobilePreview=1`,
    );
  }

  get documentFrame(): Locator {
    return this.#screen.getByLabel("Document content", { exact: true });
  }

  /** The floating top bar of the phone frame ("Back", title pill, "More"). */
  get phoneTopBar(): Locator {
    return this.#screen.getByRole("navigation", {
      name: "Page navigation",
      exact: true,
    });
  }

  /** The "…" button in the phone top bar that opens the "More" sheet. */
  get phoneMoreButton(): Locator {
    return this.phoneTopBar.getByRole("button", {
      name: "More",
      exact: true,
    });
  }

  /** The floating bottom bar of the phone frame ("Page actions"). */
  get phoneBottomBar(): Locator {
    return this.#screen.getByRole("navigation", {
      name: "Page actions",
      exact: true,
    });
  }

  /**
   * A button of the phone frame's bottom bar ("Page actions"):
   * - Web pages: Ask, Notes, Search, Add Tags, Save Page / Saved / Delete.
   * - PDFs: Ask, Notes, Tools, Search, Add Tags.
   */
  phoneFooterButton(
    label:
      | "Ask"
      | "Notes"
      | "Tools"
      | "Search"
      | "Add Tags"
      | "Save Page"
      | "Saved"
      | "Delete",
  ): Locator {
    if (label === "Notes") {
      return this.phoneBottomBar.getByRole("button", {
        name: /^Notes(?: \(\d+\))?$/,
      });
    }
    return this.phoneBottomBar.getByRole("button", {
      name: label,
      exact: true,
    });
  }

  /** The bottom sheet that Ask, Notes and Search open in on phones. */
  get phoneRouteSheet(): Locator {
    return this.#screen.getByRole("dialog", {
      name: "Memex",
      exact: true,
    });
  }

  phonePanelField(name: "Chat message" | "Note editor" | "Search"): Locator {
    return this.phoneRouteSheet.getByRole("textbox", { name, exact: true });
  }

  /** Inspect sheet-sized layers, including ones behind the editor. Small
   * controls like the composer and search box can have their own chrome. */
  async phonePanelSurfaces() {
    if (!this.#browser) {
      throw new Error(
        "ViewerPageObject needs the browser to inspect the sheet.",
      );
    }
    return this.#browser.evaluate(() => {
      const sheet = Array.from(document.getElementsByTagName("*")).find(
        (element) =>
          element.getAttribute("role") === "dialog" &&
          element.getAttribute("aria-label") === "Memex" &&
          element.checkVisibility(),
      );
      if (!sheet) throw new Error("The Memex sheet is not visible.");
      const bounds = sheet.getBoundingClientRect();
      return Array.from(sheet.getElementsByTagName("*")).flatMap((element) => {
        const rect = element.getBoundingClientRect();
        if (
          rect.width < bounds.width * 0.8 ||
          rect.height < bounds.height * 0.7 ||
          rect.right <= bounds.left ||
          rect.left >= bounds.right ||
          rect.bottom <= bounds.top ||
          rect.top >= bounds.bottom ||
          !element.checkVisibility({
            opacityProperty: true,
            visibilityProperty: true,
          })
        )
          return [];
        const style = getComputedStyle(element);
        const background = style.backgroundColor;
        const border = style.borderWidth;
        return background === "rgba(0, 0, 0, 0)" &&
          style.backgroundImage === "none" &&
          border === "0px"
          ? []
          : [{ background, image: style.backgroundImage, border }];
      });
    });
  }

  /** The bottom sheet that the top bar's "More" button opens on phones. */
  get phoneMoreSheet(): Locator {
    return this.#screen.getByRole("dialog", {
      name: "More",
      exact: true,
    });
  }

  /** The bottom sheet that the PDF bottom bar's "Tools" button opens on phones. */
  get phoneToolsSheet(): Locator {
    return this.#screen.getByRole("dialog", {
      name: "Tools",
      exact: true,
    });
  }

  /** The bottom sheet that "Add Tags" opens on phones. */
  get phoneTagsSheet(): Locator {
    return this.#screen.getByRole("dialog", {
      name: "Tags",
      exact: true,
    });
  }

  /** Dismisses the open phone route sheet (Ask, Notes, Search) with Escape. */
  async closePhoneRouteSheet(): Promise<void> {
    await this.phoneRouteSheet.press("Escape");
    await this.phoneRouteSheet.waitFor({ state: "hidden" });
  }

  /** Shift-tap on the bottom bar's Ask button: write the question first. */
  async shiftTapPhoneFooterAi(): Promise<void> {
    await this.phoneFooterButton("Ask").click({ modifiers: ["Shift"] });
  }

  // Sidebar action bar ("Dashboard actions") beside the document on desktop

  /** A button of the sidebar's action bar, by its name ("Ask AI", …). */
  sidebarActionButton(name: string): Locator {
    return this.#screen
      .getByRole("navigation", { name: "Dashboard actions", exact: true })
      .getByRole("button", { name, exact: true });
  }

  get phoneHighlightAction(): Locator {
    if (!this.#browser) throw new Error("Missing reader browser");
    return this.#browser
      .frameLocator('iframe[aria-label="Document content"]')
      .getByRole("toolbar", { name: "Highlight selection actions" })
      .getByRole("button", { name: "Highlight", exact: true });
  }

  /** The sandboxed document has an opaque origin. Read its native range
   * on demand without setting a selection or using the app's bridge. */
  async observeDocumentSelection() {
    if (!this.#browser) throw new Error("Missing reader browser");
    await this.#browser.addInitScript(() => {
      if (window === window.top) return;
      window.addEventListener("message", async (event) => {
        if (event.source !== parent || event.data !== "measure-reader-range")
          return;
        if (document.readyState !== "complete") {
          await new Promise((resolve) =>
            window.addEventListener("load", resolve, {
              once: true,
            }),
          );
        }
        await document.fonts.ready;
        const selection = window.getSelection();
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        event.ports[0].postMessage({
          text: selection?.toString() ?? "",
          scrollY: window.scrollY,
          rects: Array.from(range?.getClientRects() ?? [], (r) => ({
            left: r.left,
            right: r.right,
            top: r.top,
            bottom: r.bottom,
          })).filter((r) => r.right > r.left && r.bottom > r.top),
        });
      });
    });
  }

  async documentSelection() {
    if (!this.#browser) throw new Error("Missing reader browser");
    return this.#browser.evaluate(async () => {
      const frame = Array.from(document.getElementsByTagName("iframe")).find(
        (el) => el.getAttribute("aria-label") === "Document content",
      );
      if (!frame?.contentWindow) throw new Error("Missing document frame");
      const { port1, port2 } = new MessageChannel();
      const response = new Promise<{
        text: string;
        scrollY: number;
        rects: {
          left: number;
          right: number;
          top: number;
          bottom: number;
        }[];
      }>((resolve) => {
        port1.onmessage = (event) => resolve(event.data);
      });
      frame.contentWindow.postMessage("measure-reader-range", "*", [port2]);
      const selection = await response;
      port1.close();
      const { x, y } = frame.getBoundingClientRect();
      return {
        ...selection,
        rects: selection.rects.map((r) => ({
          left: x + r.left,
          right: x + r.right,
          top: y + r.top,
          bottom: y + r.bottom,
        })),
      };
    });
  }

  async scrollToReaderParagraph(text: RegExp) {
    if (!this.#browser) throw new Error("Missing reader browser");
    // Measure only after the saved page's styles and fonts have loaded.
    await this.documentSelection();
    const paragraph = this.#browser
      .frameLocator('iframe[aria-label="Document content"]')
      .getByText(text);
    const box = await paragraph.boundingBox();
    if (!box) throw new Error("Missing reader paragraph");
    await this.#browser.mouse.move(
      PHONE_VIEWPORT.width / 2,
      PHONE_VIEWPORT.height / 2,
    );
    // Keep the first line below MDN's sticky navigation, in the top fifth.
    await this.#browser.mouse.wheel(0, Math.round(box.y - 145));
    return paragraph;
  }

  async dragReaderText(paragraph: Locator, multiline: boolean) {
    if (!this.#browser) throw new Error("Missing reader browser");
    const box = await paragraph.boundingBox();
    if (!box) throw new Error("Missing reader paragraph");
    const mouse = this.#browser.mouse;
    await mouse.move(box.x + 2, box.y + 12);
    await mouse.down();
    await mouse.move(box.x + box.width / 2, box.y + (multiline ? 65 : 12));
    await mouse.up();
  }
}
