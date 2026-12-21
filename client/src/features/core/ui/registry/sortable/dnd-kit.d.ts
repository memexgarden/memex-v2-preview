import type { JSX as ReactJSX } from "react";

// dnd-kit declarations use the global JSX namespace from before React 19.
declare global {
  namespace JSX {
    type Element = ReactJSX.Element;
    type IntrinsicElements = ReactJSX.IntrinsicElements;
  }
}
