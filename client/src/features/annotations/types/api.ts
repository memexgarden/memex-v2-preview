/**
 * Selector which indicates the time range within a video or audio file that
 * an annotation refers to.
 */
export type MediaTimeSelector = {
  type: "MediaTimeSelector";

  /** Offset from start of media in seconds. */
  start: number;
  /** Offset from start of media in seconds. */
  end: number;
};

/**
 * Selector which identifies a document region using the selected text plus
 * the surrounding context.
 */
export type TextQuoteSelector = {
  type: "TextQuoteSelector";
  exact: string;
  prefix?: string;
  suffix?: string;
};

/**
 * Select a region using UTF-16 character offsets in the supplied root's text
 * for HTML, or in the concatenated page text for PDF.
 */
export type TextPositionSelector = {
  type: "TextPositionSelector";
  start: number;
  end: number;
};

/**
 * Selector which identifies a document region using XPaths and character offsets.
 */
export type RangeSelector = {
  type: "RangeSelector";
  startContainer: string;
  endContainer: string;
  startOffset: number;
  endOffset: number;
};

/**
 * Selector which identifies the Content Document within an EPUB that an
 * annotation was made in.
 */
type EPUBContentSelector = {
  type: "EPUBContentSelector";

  /**
   * URL of the content document. This should be an absolute HTTPS URL if
   * available, but may be relative to the root of the EPUB.
   */
  url: string;

  /**
   * EPUB Canonical Fragment Identifier for the table of contents entry that
   * corresponds to the content document.
   */
  cfi?: string;

  /** Title of the content document. */
  title?: string;
};

/**
 * Selector which identifies the page of a document that an annotation was made
 * on.
 *
 * This selector is only applicable for document types where the association of
 * content and page numbers can be done in a way that is independent of the
 * viewer and display settings. This includes inherently paginated documents
 * such as PDFs, but also content such as EPUBs when they include information
 * about the location of page breaks in printed versions of a book. It does
 * not include ordinary web pages or EPUBs without page break information
 * however.
 */
export type PageSelector = {
  type: "PageSelector";

  /** The zero-based index of the page in the document's page sequence. */
  index: number;

  /**
   * Either the page number that is displayed on the page, or the 1-based
   * number of the page in the document's page sequence, if the pages do not
   * have numbers on them.
   */
  label?: string;
};

type RectShape = {
  type: "rect";
  left: number;
  top: number;
  bottom: number;
  right: number;
};

type PointShape = {
  type: "point";
  x: number;
  y: number;
};

type Shape = RectShape | PointShape;

/**
 * Selector which identifies a region of the document defined by a shape.
 *
 * # Anchors
 *
 * The shape's coordinates may be relative to an _anchor_ element within the
 * document. For example a page in a PDF or an `<img>` in an HTML document. For
 * document types where a location can be fully specified by the shape
 * coordinates alone (such as images, but not PDFs or HTML documents), the
 * anchor is optional.
 *
 * # Coordinate systems
 *
 * Shape selectors should be defined using the natural coordinate system for the
 * anchor element in the document, enabling an annotation made in one viewer to
 * be resolved to the same location in a different viewer, with different view
 * settings (zoom, rotation etc.). For common document and anchor types, these
 * are as follows:
 *
 * - For PDFs, PDF user space coordinates (points), with the origin at the
 *   bottom-left corner of the page.
 * - For images, pixels with the origin at the top-left
 */
export type ShapeSelector = {
  type: "ShapeSelector";

  shape: Shape;

  /**
   * Specifies the element of the document that the shape is relative to.
   *
   * This can be omitted in document types such as images, where the coordinates
   * on their own can specify a unique location in the document.
   *
   * Supported values:
   *
   * - "page" - The page identified by the annotation's {@link PageSelector}.
   */
  anchor?: "page";

  /**
   * Specifies the bounding box of the visible area of the anchor element,
   * in the same coordinates used by {@link ShapeSelector.shape}.
   *
   * This enables interpreting the coordinates in the shape relative to the
   * anchor element as a whole.
   *
   * Examples of how the visible area is determined for common document and
   * anchor types:
   *
   * - For a PDF page, the box is the intersection of the media and crop box,
   *   which is usually equal to the crop box. See https://www.pdf2go.com/blog/what-are-pdf-boxes.
   * - For an SVG, these are the coordinates of the `viewBox` element
   * - For an image, `left` and `top` are zero and `right` and `bottom` are the
   *   width and height of the image in pixels.
   */
  view?: {
    left: number;
    top: number;
    right: number;
    bottom: number;
  };

  /** The text contained inside this shape. */
  text?: string;
};

type PdfPageCoordinateSpace = "pdf-page";
type PdfPageCoordinateOrigin = "top-left" | "bottom-left";
type PdfPageCoordinateUnits = "points";

export type PdfPagePoint = {
  x: number;
  y: number;
};

export type PdfPageRect = {
  origin: PdfPagePoint;
  size: {
    width: number;
    height: number;
  };
};

type PdfPageGeometryBase = {
  pageIndex: number;
  coordinateSpace: PdfPageCoordinateSpace;
  origin: PdfPageCoordinateOrigin;
  units: PdfPageCoordinateUnits;
};

type PageTextPositionSelector = {
  type: "PageTextPositionSelector";
  ranges: Array<{
    pageIndex: number;
    start: number;
    end: number;
  }>;
};

export type TextRegionSelector = {
  type: "TextRegionSelector";
  regions: Array<
    PdfPageGeometryBase & {
      rects: PdfPageRect[];
    }
  >;
};

export type PageShapeSelector = {
  type: "PageShapeSelector";
  pageIndex: number;
  coordinateSpace: PdfPageCoordinateSpace;
  origin: PdfPageCoordinateOrigin;
  units: PdfPageCoordinateUnits;
  opacity?: number;
  shape:
    | {
        type: "rectangle" | "ellipse";
        rect: PdfPageRect;
        rotation?: number;
        unrotatedRect?: PdfPageRect;
      }
    | {
        type: "line";
        start: PdfPagePoint;
        end: PdfPagePoint;
      }
    | {
        type: "polyline" | "polygon";
        points: PdfPagePoint[];
      };
};

export type InkSelector = {
  type: "InkSelector";
  pageIndex: number;
  coordinateSpace: PdfPageCoordinateSpace;
  origin: PdfPageCoordinateOrigin;
  units: PdfPageCoordinateUnits;
  opacity?: number;
  strokes: Array<{
    points: PdfPagePoint[];
    width?: number;
  }>;
};

export type PageObjectSelector = {
  type: "PageObjectSelector";
  pageIndex: number;
  coordinateSpace: PdfPageCoordinateSpace;
  origin: PdfPageCoordinateOrigin;
  units: PdfPageCoordinateUnits;
  objectType: "free-text" | "sticky-note" | "stamp" | "unknown";
  rect: PdfPageRect;
  rotation?: number;
  unrotatedRect?: PdfPageRect;
};

/**
 * Serialized representation of a region of a document which an annotation
 * pertains to.
 */
export type Selector =
  | TextQuoteSelector
  | TextPositionSelector
  | RangeSelector
  | EPUBContentSelector
  | MediaTimeSelector
  | PageSelector
  | ShapeSelector
  | PageTextPositionSelector
  | TextRegionSelector
  | PageShapeSelector
  | InkSelector
  | PageObjectSelector;
