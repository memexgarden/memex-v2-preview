type Rect = {
  type: "rect";
  left: number;
  top: number;
  right: number;
  bottom: number;
};

type Point = {
  type: "point";
  x: number;
  y: number;
};

/**
 * Shapes used to define 2D regions of a document that an annotation can be
 * associated with.
 */
type Shape = Rect | Point;

/**
 * Specifies a region of a document as a combination of an anchor element and
 * a shape whose coordinates are relative to the anchor.
 */
export type ShapeAnchor = {
  /**
   * Element which coordinates in {@link ShapeAnchor.shape} are relative to.
   *
   * For example in a PDF where there is one container element in the viewport
   * per page, the anchor element is the page on which the annotation was made.
   */
  anchor: Element;

  /** Shape with coordinates relative to the {@link ShapeAnchor.anchor}. */
  shape: Shape;

  /**
   * Specifies how to interpret the coordinates of the {@link ShapeAnchor.shape}.
   *
   * - "anchor" - Coordinate system where `[0, 0]` is the top-left corner of the
   *   anchor element and `[1, 1]` is the bottom-right corner.
   */
  coordinates: "anchor";
};
