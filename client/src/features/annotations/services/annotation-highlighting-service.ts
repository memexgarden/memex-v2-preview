import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { HighlightDom } from "./highlight-dom";
import { AnnotationRenderer, type LoadHighlightUserBubbles } from "./renderer";

export class AnnotationHighlightingService extends AnnotationRenderer {
  constructor(
    private readonly deps: {
      dom: HighlightDom;
      logger: LoggerServiceInterface;
      loadUserBubbles?: LoadHighlightUserBubbles;
    },
  ) {
    const { dom } = deps;
    super(
      { document: dom.deps.document, logger: deps.logger },
      dom.highlighter,
      dom.styleHighlights.bind(dom),
      dom.bindHighlightClickHandlers.bind(dom),
      deps.loadUserBubbles,
    );
    this.deps.dom.unmountBubbleList = (list) => this.unmountBubbleList(list);
  }
}
