import { Effect } from 'effect'
import type { HighlightElement } from '@/features/annotations/highlighter'
import type { AnnotationHighlightingServiceInterface } from './types'

// TODO: Fully implement this
export class AnnotationHighlightingTestService implements AnnotationHighlightingServiceInterface {
    renderHighlights: AnnotationHighlightingServiceInterface['renderHighlights'] =
        () => Effect.succeed(new Map<string, HighlightElement[]>())
    renderOneHighlight: AnnotationHighlightingServiceInterface['renderOneHighlight'] =
        () => Effect.succeed(null)
    renderHighlightRange: AnnotationHighlightingServiceInterface['renderHighlightRange'] =
        () => {
            return []
        }
    styleHighlights: AnnotationHighlightingServiceInterface['styleHighlights'] =
        () => {}
    createHighlightSelector: AnnotationHighlightingServiceInterface['createHighlightSelector'] =
        async () => {
            return null
        }
    removeHighlights: AnnotationHighlightingServiceInterface['removeHighlights'] =
        () => {}
    setHighlightFocus: AnnotationHighlightingServiceInterface['setHighlightFocus'] =
        () => {}
    selectHighlight: AnnotationHighlightingServiceInterface['selectHighlight'] =
        () => {
            return null
        }
    scrollToHighlights: AnnotationHighlightingServiceInterface['scrollToHighlights'] =
        () => {}
    refreshHighlightColor: AnnotationHighlightingServiceInterface['refreshHighlightColor'] =
        () => {}
    applyColorToHighlight: AnnotationHighlightingServiceInterface['applyColorToHighlight'] =
        () => {}
    findHighlightsByContentId: AnnotationHighlightingServiceInterface['findHighlightsByContentId'] =
        () => {
            return []
        }
}
