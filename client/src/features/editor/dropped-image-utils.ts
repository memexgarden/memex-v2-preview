import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { EventEmitter } from '@app/common/features/core/events/event-emitter'
import { emitErrorToContentScript } from '@/content-script/events'
import type { ExtUIEvent } from '@/ui-scripts/types'

export const UNSUPPORTED_IMAGE_DROP_MESSAGE =
    'Drag & Drop does not work for this image. Copy & Paste instead'

const IMAGE_URL_PATTERN = /https?:\/\/[^\s<>"']+\.(jpg|jpeg|png|gif|webp|svg)/i

export const normalizeDroppedImageUrl = (
    imageUrl: string | undefined,
): string | undefined => {
    if (!imageUrl) {
        return undefined
    }

    const urlMatch = imageUrl.match(IMAGE_URL_PATTERN)
    if (urlMatch) {
        return urlMatch[0]
    }

    if (imageUrl.startsWith('http://') || imageUrl.startsWith('https://')) {
        return imageUrl
    }

    return undefined
}

export const showUnsupportedImageDropError = (
    events: EventEmitter<ExtUIEvent>,
    logger: LoggerServiceInterface,
) => {
    emitErrorToContentScript({
        events,
        logger,
        message: UNSUPPORTED_IMAGE_DROP_MESSAGE,
        errorCategory: 'red',
    })
}
