type GetTextContentParameters = {
  /**
   * Whether to convert all whitespace to an ASCII space char.
   * Obsolete since https://github.com/mozilla/pdf.js/pull/14527.
   */
  normalizeWhitespace: boolean;
};

type TextContentItem = {
  str: string;
};

type TextContent = {
  items: TextContentItem[];
};

type GetViewportParameters = {
  scale: number;
  rotation?: number;
};

/** Tuple of `[left, bottom, right, top]` coordinates. */
type ViewBox = [number, number, number, number];

type PageViewport = {
  viewBox: ViewBox;
  userUnit: number;
  width: number;
  height: number;

  /** Convert an (x, y) coordinate in PDF units to viewport coordinates. */
  convertToViewportPoint(x: number, y: number): [number, number];

  /** Convert an (x, y) coordinate in viewport coordinates to PDF units. */
  convertToPdfPoint(x: number, y: number): [number, number];
};

/**
 * Tracks page rendering progress.
 *
 * See https://github.com/mozilla/pdf.js/blob/2f7d163dfdf40225479d1cc8f6d8ebd9e5273ca6/src/display/api.js#L3267.
 */
type RenderTask = {
  get promise(): Promise<void>;
};

/**
 * Page rendering parameters.
 *
 * See https://github.com/mozilla/pdf.js/blob/2f7d163dfdf40225479d1cc8f6d8ebd9e5273ca6/src/display/api.js#L1284.
 */
type RenderParameters = {
  canvasContext: CanvasRenderingContext2D;
  viewport: PageViewport;
};

type PDFPageProxy = {
  /** Return the number of degrees the page is rotated clockwise. */
  get rotate(): number;

  getTextContent(o?: GetTextContentParameters): Promise<TextContent>;

  /**
   * Render a page to a canvas context.
   *
   * See https://github.com/mozilla/pdf.js/blob/2f7d163dfdf40225479d1cc8f6d8ebd9e5273ca6/src/display/api.js#L1509.
   */
  render(params: RenderParameters): RenderTask;

  /**
   * Return the visible portion of this page in user space units as an
   * `[x1, y1, x2, y2]` tuple.
   */
  get view(): ViewBox;

  getViewport(params: GetViewportParameters): PageViewport;
};

export type PDFPageView = {
  /** Container element for the PDF page. */
  div: HTMLElement;

  /**
   * The page label that is displayed in the current page input field.
   *
   * If null, PDF.js will display a 1-based page number instead.
   */
  pageLabel: string | null;

  pdfPage: PDFPageProxy;
  textLayer: TextLayer | null;
  /** PDF.js rendering state: 0 initial, 1 running, 2 paused, 3 finished. */
  renderingState: number;

  /**
   * Return the viewport describing the transformation between the PDF page
   * coordinate space and the view.
   */
  viewport: PageViewport;

  /**
   * Return the `[x, y]` coordinates in PDF user space that correspond to a
   * given position in the viewport for this page.
   */
  getPagePoint(x: number, y: number): [number, number];
};

type TextLayer = {
  /**
   * This prop is private in PDF.js >=4.5, so we cannot safely trust it's
   * publicly exposed
   */
  renderingDone?: boolean;
  /**
   * New name for root element of text layer in PDF.js >= v3.2.146
   */
  div?: HTMLElement;
  /** Old name for root element of text layer. */
  textLayerDiv?: HTMLElement;
};
