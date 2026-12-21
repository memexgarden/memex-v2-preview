import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { EventEmitter } from '@app/common/features/core/events/event-emitter'
import type { ExtUIEvent } from '@/ui-scripts/types'

export type ContentScriptEvent = ExtUIEvent

// TODO: This seems like an unneeded level of indirection - just emit the event directly
export const emitErrorToContentScript = ({
    events,
    message,
    logger,
    errorCategory = 'yellow',
}: {
    events: EventEmitter<any> // oxlint-disable-line typescript/no-explicit-any
    message: string
    logger: LoggerServiceInterface
    errorCategory?: 'red' | 'yellow' | 'green'
}) => {
    if (!events) {
        logger.warn('Content script events are unavailable to show an error')
        return
    }

    const trimmedMessage = message?.trim()
    if (!trimmedMessage) {
        return
    }

    events.emitDetached({
        type: 'showError',
        errorCategory,
        message: trimmedMessage,
    })
}
