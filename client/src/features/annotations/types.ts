import type { ReactNode } from "@/features/core/logic/react-types";
import type { App } from "@/features/core/types";
import type { MemexEditorProps } from "@/features/editor/types";
import type { ExtUIContextProviderProps } from "@/ui-scripts/context-provider";

import type { HighlightElement } from "./highlighter";

export type { HighlightElement } from "./highlighter";
export type { ShapeAnchor } from "./types/annotator";
export type {
  InkSelector,
  PageObjectSelector,
  PageSelector,
  PageShapeSelector,
  PdfPagePoint,
  PdfPageRect,
  Selector,
  ShapeSelector,
  TextQuoteSelector,
  TextRegionSelector,
} from "./types/api";
export type { PDFPageView } from "./types/pdfjs";

export type HighlightHoverUser = {
  id: string;
  name?: string | null;
  annotationId?: string;
  hasAnnotationNote?: boolean;
};
export type HighlightUserBubbleContext = Pick<
  ExtUIContextProviderProps,
  "services" | "bgModules" | "events" | "globalLogic" | "globalState"
> &
  // The bubbles do not read the capabilities, but the UI context needs
  // them; a host without the full app UI gives none and gets the static
  // avatars.
  Pick<Partial<ExtUIContextProviderProps>, "shadowRoot" | "uiCapabilities"> & {
    app: App;
  };

export type HighlightUserBubblesMountParams = {
  container: HTMLElement;
  users: HighlightHoverUser[];
  context?: HighlightUserBubbleContext;
};

export interface HighlightAnchoringGlobalLogicPluginState {
  renderedHighlights: Map<string, HighlightElement[]>;
  showOnlyMyNotes?: boolean;
}

export type AnnotationEditorReferenceSearchProviderProps = {
  children?: ReactNode;
  onReferenceSearchStateChange: NonNullable<
    MemexEditorProps["onReferenceSearchStateChange"]
  >;
};
