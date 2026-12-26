import type { ReactNode } from "@/features/core/logic/react-types";
import type { LogicPluginLifecycle } from "@app/common/features/core/logic/logic";
import type { LogicStateStore } from "@app/common/features/core/logic/use-logic-state";
import type {
  AnnotationEntity,
  SelectorEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { App } from "@/features/core/types";
import type { MemexEditorProps } from "@/features/editor/types";
import type { JSONContent } from "@tiptap/core";
import type { ExtUIContextProviderProps } from "@/features/core/live/ui/context-provider";

import type { HighlightElement } from "./utils/highlighter";

export type { HighlightElement } from "./utils/highlighter";
export type { ShapeAnchor } from "./utils/annotator-types";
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
} from "./utils/selector-types";
export type { PDFPageView } from "./utils/pdfjs-types";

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

/** The highlights plugin of the global UI Logic, as other features use it. */
export interface HighlightAnchoringGlobalPluginInterface
  extends
    LogicPluginLifecycle,
    LogicStateStore<HighlightAnchoringGlobalLogicPluginState> {
  applyViewerBridgeSnapshot(
    update: Partial<HighlightAnchoringGlobalLogicPluginState>,
  ): void;
  setRenderedHighlights(
    renderedHighlights: HighlightAnchoringGlobalLogicPluginState["renderedHighlights"],
  ): void;
  clearRenderedHighlights(): void;
  rerenderHighlightsForCurrentState(): Promise<void>;
  renderHighlights(
    selectors: SelectorEntity[],
    options?: { allowTextChunkSelectors?: boolean; reconcilePage?: boolean },
  ): Promise<void>;
  addHighlight(
    selection: Selection | Range,
    shouldRender?: boolean,
    color?: number,
    content?: JSONContent,
  ): Promise<TextSelectorEntity | null>;
  removeHighlight(selectorId: string): void;
  selectHighlight(selectorId: string, searchRoot?: ParentNode): Range | null;
  clearHighlightSelection(selectorId?: string): void;
  anchorAndScrollToSelector(contentId: string): Promise<void>;
  /** False when a jump to the highlight opens another page. */
  isOnCurrentPage(selector: SelectorEntity): boolean;
  findAnnotationBySelectorId(selectorId: string): AnnotationEntity | null;
  findAnnotationsBySelectorId(selectorId: string): AnnotationEntity[];
  resolveSelectorColor(selector: SelectorEntity): string;
  refreshHighlightColors(): void;
}
