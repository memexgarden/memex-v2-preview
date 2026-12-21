import type { SearchResultEntity } from '../search-container/logic'
import { isDirectUiSafeImageUrl } from '@/utils/direct-ui-safe-image-url'
import { IMAGE_NATIVE_FULLSCREEN_TARGET_ATTRIBUTE } from './constants'
import { getFaviconUrl } from '../../utils'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'

/** Marks the link that covers a result card; it stands for the card itself. */
export const RESULT_CARD_LINK_ATTRIBUTE = 'data-result-card-link'

export const isResultCardLinkTarget = (target: EventTarget | null): boolean =>
    target instanceof Element &&
    target.closest(`[${RESULT_CARD_LINK_ATTRIBUTE}="true"]`) != null

/** A click that the browser handles on a link: new tab, new window, download. */
export const isBrowserModifiedClick = (event: {
    metaKey: boolean
    ctrlKey: boolean
    shiftKey: boolean
    altKey: boolean
}): boolean => event.metaKey || event.ctrlKey || event.shiftKey || event.altKey

export const isResultCardInteractiveTarget = (
    target: HTMLElement | null,
): boolean =>
    target?.closest(
        [
            '[data-result-card-interactive="true"]',
            '[data-inline-video-player="true"]',
            '[data-result-card-action-menu="true"]',
            '[data-testid="mobile-action-sheet-panel"]',
            'button',
            `a:not([${RESULT_CARD_LINK_ATTRIBUTE}="true"])`,
            'input',
            'textarea',
            'select',
            '[role="button"]',
            '[contenteditable="true"]',
        ].join(','),
    ) != null

export const isResultCardMobileActionTarget = (
    target: HTMLElement | null,
): boolean =>
    target?.closest('[data-result-card-mobile-action-target="true"]') != null

const getImageNativeFullscreenTarget = (
    target: EventTarget | null,
): HTMLElement | null =>
    target instanceof HTMLElement
        ? target.closest<HTMLElement>(
              `[${IMAGE_NATIVE_FULLSCREEN_TARGET_ATTRIBUTE}]`,
          )
        : null

export const getImageNativeFullscreenDetailsFromTarget = (
    target: EventTarget | null,
): { url: string; altText?: string } | null => {
    const fullscreenTarget = getImageNativeFullscreenTarget(target)
    if (fullscreenTarget == null) {
        return null
    }

    const image =
        fullscreenTarget instanceof HTMLImageElement
            ? fullscreenTarget
            : fullscreenTarget.querySelector('img')
    const url = fullscreenTarget.getAttribute(
        IMAGE_NATIVE_FULLSCREEN_TARGET_ATTRIBUTE,
    )
    if (!url) {
        return null
    }

    return {
        url,
        altText: image?.alt || undefined,
    }
}

export const isResultCardDragExcludedTarget = (
    target: EventTarget | null,
): boolean => {
    if (!(target instanceof Element)) {
        return false
    }

    return (
        target.closest(
            [
                '[data-testid="text-section"]',
                '[data-result-card-description="true"]',
                '[data-result-card-media-slot="true"]',
                'img',
                'picture',
                'figure',
                'video',
                'canvas',
                'svg',
            ].join(','),
        ) != null
    )
}

export const isResultCardDragHandleTarget = (
    target: EventTarget | null,
): boolean =>
    target instanceof Element &&
    target.closest('.result-card-select-button') != null

export const getEventClientPoint = (
    event: Event,
): { x: number; y: number } | null => {
    if (
        event instanceof MouseEvent ||
        (typeof PointerEvent !== 'undefined' && event instanceof PointerEvent)
    ) {
        return { x: event.clientX, y: event.clientY }
    }

    return null
}

export const createResultCardDragImage = (
    entity: SearchResultEntity,
    runtimeConfig: ImageUrlRuntimeConfig | undefined,
): HTMLDivElement => {
    const faviconUrl = runtimeConfig
        ? getFaviconUrl(entity, runtimeConfig)
        : undefined
    const dragImg = document.createElement('div')
    dragImg.className =
        'fixed flex items-center gap-2 px-3 py-1.5 bg-card text-card-foreground border text-xs pointer-events-none whitespace-nowrap'
    dragImg.style.top = '-1000px'
    dragImg.style.zIndex = '-1000'

    if (faviconUrl && isDirectUiSafeImageUrl(faviconUrl)) {
        const img = document.createElement('img')
        img.src = faviconUrl
        img.className = 'size-4'
        dragImg.appendChild(img)
    }

    const text = document.createElement('span')
    text.innerText = 'Drop into Context'
    dragImg.appendChild(text)

    return dragImg
}
