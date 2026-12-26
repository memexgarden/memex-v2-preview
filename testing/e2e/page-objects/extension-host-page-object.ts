import type { Browser } from "@e2e-dev/web";
import type { Locator } from "e2e";

const UI_HOST = "#memex-in-page-ui-host";
const STANDBY_HOST = "#memex-in-page-standby-host";

/**
 * The website the extension runs on (outside the extension's shadow root):
 * selecting its text the way a person drags the mouse, and the highlights the
 * extension paints into it. Never asserts.
 *
 * Highlights are `<memex-highlight>` elements the extension wraps around the
 * highlighted text; they carry no role or name, so they are the one CSS
 * locator here (the same element the extension renders for every highlight).
 */
export class ExtensionHostPageObject {
  readonly highlights: Locator;
  /**
   * The first paragraph of the article. Paragraphs have no ARIA role and
   * the page is a third-party site, so this is a CSS locator on its markup.
   */
  readonly firstParagraph: Locator;

  constructor(private readonly browser: Browser) {
    this.highlights = browser.locator("memex-highlight");
    this.firstParagraph = browser.locator("main p").first();
  }

  /** The n-th (0-based) paragraph of the article; see `firstParagraph`. */
  paragraph(index: number): Locator {
    return this.browser.locator("main p").nth(index);
  }

  /** The page's main heading (its title); a CSS locator like the paragraphs. */
  get mainHeading(): Locator {
    return this.browser.locator("h1").first();
  }

  /** Scrolls the page to its footer, like a person scrolling down. */
  async scrollToPageEnd(): Promise<void> {
    await this.browser.locator("footer").last().scrollIntoView();
  }

  /** Scrolls the page back to its title. */
  async scrollToPageTop(): Promise<void> {
    await this.mainHeading.scrollIntoView();
  }

  /** The article paragraph whose text contains `text`. */
  paragraphWith(text: string): Locator {
    return this.browser.locator("main p").filter({ hasText: text }).first();
  }

  textOnPage(text: string): Locator {
    return this.browser.locator("body").getByText(text).first();
  }

  /** The highlight marks whose text contains `text`. */
  highlightOf(text: string): Locator {
    return this.highlights.filter({ hasText: text });
  }

  /**
   * Selects text of `block` by dragging the mouse across its first line,
   * from its start to `widthPx` to the right, like a person would. Returns
   * the selected text as the browser reports it (the live page's words).
   */
  async dragSelectFirstLine(block: Locator, widthPx = 400): Promise<string> {
    await block.scrollIntoView();
    const box = await block.boundingBox();
    if (!box) {
      throw new Error("The text block to select has no box");
    }
    const y = box.y + 8;
    await this.browser.mouse.move(box.x + 2, y);
    await this.browser.mouse.down();
    await this.browser.mouse.move(box.x + widthPx / 2, y + 2);
    await this.browser.mouse.move(box.x + widthPx, y + 2);
    await this.browser.mouse.up();
    return this.selectedText();
  }

  /**
   * Selects text of the article paragraph that contains `text` by dragging
   * the mouse from the start of its first line to the middle of its second
   * line, so the selection wraps. Returns the selected text as the browser
   * reports it.
   */
  async dragSelectIntoSecondLine(text: string): Promise<string> {
    const block = this.paragraphWith(text);
    await block.scrollIntoView();
    const box = await block.boundingBox();
    if (!box) {
      throw new Error("The text block to select has no box");
    }
    const lineHeight = await this.browser.evaluate((wanted: string) => {
      const paragraph = Array.from(document.querySelectorAll("main p")).find(
        (element) => element.textContent?.includes(wanted),
      );
      return paragraph ? parseFloat(getComputedStyle(paragraph).lineHeight) : 0;
    }, text);
    if (!lineHeight) {
      throw new Error("The text block to select has no line height");
    }
    const y = box.y + 8;
    await this.browser.mouse.move(box.x + 2, y);
    await this.browser.mouse.down();
    await this.browser.mouse.move(box.x + box.width / 2, y + 2);
    await this.browser.mouse.move(box.x + box.width / 2, y + lineHeight);
    await this.browser.mouse.up();
    return this.selectedText();
  }

  /**
   * Selects from the last line above the first picture of the article to the
   * first line below it by dragging the mouse, so the selection holds the
   * picture. Waits for the picture first, because it moves the text below it.
   */
  async dragSelectAroundFirstPicture(): Promise<string> {
    const picture = this.browser.locator("main p img").first();
    await picture.scrollIntoView();
    await this.browser.evaluate(async () => {
      await document.querySelector<HTMLImageElement>("main p img")?.decode();
      return true;
    });
    await picture.scrollIntoView();
    const lines = await this.browser.evaluate(() => {
      const block = document.querySelector("main p img")?.closest("p");
      const above = block?.previousElementSibling?.getBoundingClientRect();
      const below = block?.nextElementSibling?.getBoundingClientRect();
      return above && below
        ? { left: above.left, above: above.bottom - 8, below: below.top + 8 }
        : null;
    });
    if (!lines) {
      throw new Error("The picture has no text above and below it");
    }
    await this.browser.mouse.move(lines.left + 2, lines.above);
    await this.browser.mouse.down();
    await this.browser.mouse.move(lines.left + 100, lines.above + 2);
    await this.browser.mouse.move(lines.left + 200, lines.below);
    await this.browser.mouse.up();
    return this.selectedText();
  }

  /** The current text selection of the page. */
  async selectedText(): Promise<string> {
    return this.browser.evaluate(() => window.getSelection()?.toString() ?? "");
  }

  /** Preserve object identity across a same-document navigation without changing the DOM. */
  async rememberHighlights(): Promise<void> {
    await this.highlights.first().waitFor({ state: "visible" });
    await this.browser.evaluate(() => {
      return Reflect.set(
        window,
        "__memexObservedMarks",
        Array.from(document.querySelectorAll("memex-highlight")),
      );
    });
  }

  async highlightsStillAttached(): Promise<boolean> {
    return this.browser.evaluate(() => {
      const marks = Reflect.get(window, "__memexObservedMarks") as
        Element[] | undefined;
      return Boolean(marks?.length && marks.every((mark) => mark.isConnected));
    });
  }

  /** The painted background colour of the first highlight mark. */
  async firstHighlightBackground(): Promise<string> {
    await this.highlights.first().waitFor({ state: "visible" });
    return this.browser.evaluate(() => {
      const mark = document.querySelector("memex-highlight");
      return mark ? getComputedStyle(mark).backgroundColor : "";
    });
  }

  /**
   * The width the website lays its content out in (its root element), which
   * shrinks when the extension's sidebar sits beside the page.
   */
  async contentWidth(): Promise<number> {
    return this.browser.evaluate(() =>
      Math.round(document.documentElement.getBoundingClientRect().width),
    );
  }

  /** The browser window's viewport in CSS pixels. */
  async viewportSize(): Promise<{ width: number; height: number }> {
    return this.browser.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
    }));
  }

  /**
   * Whether a click at the point would land on the website itself rather
   * than on the extension's in-page UI (its shadow host is what the page
   * sees for anything the extension draws there).
   */
  async pageReceivesPointerAt(x: number, y: number): Promise<boolean> {
    return this.browser.evaluate(
      ({ x, y }: { x: number; y: number }) => {
        const hit = document.elementFromPoint(x, y);
        return hit != null && hit.closest("#memex-in-page-ui-host") == null;
      },
      { x, y },
    );
  }

  /** Whether only the standby is on the page, and not the in-page UI. */
  async hasOnlyStandby(): Promise<boolean> {
    const { standby, ui } = await this.memexHosts();
    return standby && !ui;
  }

  /** Whether only the in-page UI is on the page, and no longer the standby. */
  async hasOnlyInPageUi(): Promise<boolean> {
    const { standby, ui } = await this.memexHosts();
    return ui && !standby;
  }

  private memexHosts(): Promise<{ standby: boolean; ui: boolean }> {
    return this.browser.evaluate(
      ({ ui, standby }: { ui: string; standby: string }) => ({
        standby: document.querySelector(standby) !== null,
        ui: document.querySelector(ui) !== null,
      }),
      { ui: UI_HOST, standby: STANDBY_HOST },
    );
  }

  /**
   * Presses Tab nine times from the last link in the footer of the website,
   * which Memex follows, and names its controls that took the focus: those of
   * the in-page UI, or of the standby that stands in for it until its first use.
   */
  async tabStopsInMemex(): Promise<string[]> {
    const footer = this.browser.locator("body").getByRole("contentinfo");
    await footer.getByRole("link").last().focus();
    const stops: string[] = [];
    for (let press = 0; press < 9; press++) {
      await this.browser.keyboard.press("Tab");
      const name = await this.browser.evaluate((hosts: string) => {
        const host = document.activeElement;
        if (!host?.matches(hosts)) return null;
        const control = host.shadowRoot?.activeElement;
        return control?.ariaLabel ?? control?.textContent ?? "";
      }, `${UI_HOST}, ${STANDBY_HOST}`);
      if (name !== null) stops.push(name);
    }
    return stops;
  }

  /** Clicks the first highlight mark whose text contains `text`. */
  async clickHighlight(text: string): Promise<void> {
    await this.highlightOf(text).first().tap();
  }
  /**
   * Every highlight mark on the page with its text and painted colours
   * (computed style), whether it is the focused one and whether it sits
   * in or around a link, in document order. Colours are `rgb(…)` strings.
   */
  async highlightMarkStyles(): Promise<HighlightMarkStyle[]> {
    return this.browser.evaluate(() =>
      Array.from(document.querySelectorAll("memex-highlight")).map((mark) => {
        const style = getComputedStyle(mark);
        const box = mark.getBoundingClientRect();
        return {
          text: mark.textContent ?? "",
          backgroundColor: style.backgroundColor,
          color: style.color,
          outlineColor: style.outlineColor,
          outlineStyle: style.outlineStyle,
          focused: mark.classList.contains("memex-highlight-focused"),
          inLink:
            mark.closest("a[href]") != null ||
            mark.querySelector("a[href]") != null,
          inView:
            box.bottom > 0 && box.top < window.innerHeight && box.width > 0,
        };
      }),
    );
  }

  /**
   * Every highlight mark on the page with the box it paints (top and
   * height relative to the page, in CSS pixels), its outline and bottom
   * border widths and its background colour, in document order.
   */
  async highlightMarkBoxes(): Promise<HighlightMarkBox[]> {
    return this.browser.evaluate(() =>
      Array.from(document.querySelectorAll("memex-highlight")).map((mark) => {
        const style = getComputedStyle(mark);
        const box = mark.getBoundingClientRect();
        return {
          text: mark.textContent ?? "",
          top: box.top + window.scrollY,
          height: box.height,
          outlineWidth:
            style.outlineStyle === "none" ? 0 : parseFloat(style.outlineWidth),
          borderBottomWidth:
            style.borderBottomStyle === "none"
              ? 0
              : parseFloat(style.borderBottomWidth),
          backgroundColor: style.backgroundColor,
          color: style.color,
          focused: mark.classList.contains("memex-highlight-focused"),
          inLink:
            mark.closest("a[href]") != null ||
            mark.querySelector("a[href]") != null,
        };
      }),
    );
  }

  /**
   * On a page that renders a PDF with PDF.js (page canvases under a
   * transparent text layer), the extension paints each highlight as an SVG
   * shape over the canvas, and a selected highlight as a copy of that shape
   * drawn on top. Per shape, in document order: its fill and its selected
   * copy's fill (`null` when not selected), as computed `rgb(…)` strings.
   */
  async pdfHighlightShapes(): Promise<PdfHighlightShape[]> {
    return this.browser.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          "svg.memex-highlight-layer rect:not([data-is-focused])",
        ),
      ).map((shape) => {
        const id = shape.getAttribute("data-focused-id");
        const copy = id
          ? shape.parentElement?.querySelector(
              `[data-focused-id="${id}"][data-is-focused]`,
            )
          : null;
        return {
          fill: getComputedStyle(shape).fill,
          selectedFill: copy ? getComputedStyle(copy).fill : null,
        };
      }),
    );
  }

  /**
   * The text colour the page paints `text` in: the computed colour of the
   * innermost element whose own text contains it (a highlight mark when
   * the words are highlighted).
   */
  async textColorOf(text: string): Promise<string | null> {
    return this.browser.evaluate((wanted: string) => {
      const walker = document.createTreeWalker(
        document.body,
        NodeFilter.SHOW_TEXT,
      );
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.textContent?.includes(wanted) && node.parentElement) {
          return getComputedStyle(node.parentElement).color;
        }
      }
      return null;
    }, text);
  }
}

/** One highlight mark as the page paints it; see `highlightMarkStyles`. */
export type HighlightMarkStyle = {
  text: string;
  backgroundColor: string;
  color: string;
  outlineColor: string;
  outlineStyle: string;
  focused: boolean;
  inLink: boolean;
  inView: boolean;
};

/** One PDF highlight shape; see `pdfHighlightShapes`. */
export type PdfHighlightShape = {
  fill: string;
  selectedFill: string | null;
};

export type HighlightMarkBox = {
  text: string;
  top: number;
  height: number;
  outlineWidth: number;
  borderBottomWidth: number;
  backgroundColor: string;
  color: string;
  focused: boolean;
  inLink: boolean;
};
