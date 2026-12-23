import type { KatexOptions } from "katex";
import type {
  LatexRenderRequestMessage,
  LatexRenderResponseMessage,
} from "./extension-messages";

export type LatexRenderOptions = Pick<
  KatexOptions,
  "displayMode" | "output" | "strict" | "throwOnError"
>;

export type LatexRendererSubscriber = () => void;

export interface LatexRenderer {
  isLatexRendererReady: () => boolean;
  preloadLatexRenderer: () => Promise<void>;
  renderLatexToString: (
    latex: string,
    options: LatexRenderOptions,
  ) => string | null;
  subscribeToLatexRenderer: (subscriber: LatexRendererSubscriber) => () => void;
}

/** Renders with KaTeX in this page. It gives null until KaTeX has loaded. */
export interface DynamicLatexServiceInterface {
  isReady(): boolean;
  preload(): Promise<void>;
  renderLatexToString: LatexRenderer["renderLatexToString"];
}

/** Renders in the offscreen document of the extension. */
export interface LatexOffscreenServiceInterface {
  isAvailable(): boolean;
  renderLatex(
    request: LatexRenderRequestMessage,
  ): Promise<LatexRenderResponseMessage | undefined>;
}
