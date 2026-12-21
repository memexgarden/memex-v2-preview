import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { HighlightDom } from './highlight-dom'
import { AnnotationRenderer, type LoadHighlightUserBubbles } from './renderer'

export class AnnotationHighlightingService extends AnnotationRenderer {
    constructor(
        dom: HighlightDom,
        options: {
            logger: LoggerServiceInterface
            loadUserBubbles?: LoadHighlightUserBubbles
        },
    ) {
        super(
            { document: dom.deps.document, logger: options.logger },
            dom.highlighter,
            dom.styleHighlights.bind(dom),
            dom.bindHighlightClickHandlers.bind(dom),
            options.loadUserBubbles,
        )
        dom.unmountBubbleList = (list) => this.unmountBubbleList(list)
    }
}
