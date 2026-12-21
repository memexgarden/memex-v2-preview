import {
    isTabletSizedViewport,
    type NativeMobileDeviceType,
} from '@app/common/features/ui-environment/viewport-size'
import { isBrowserTouchDevice } from '@/features/core/utils/browser-touch-device'
import {
    getNativeHostEnvironment,
    isNativeAppShell,
    type HostPresentation,
} from './host-environment'

export { isBrowserTouchDevice } from '@/features/core/utils/browser-touch-device'

export type BrowserOrientation = 'portrait' | 'landscape'
export type PointerInputType = 'mouse' | 'touch' | 'pen' | null

export interface BrowserDeviceInfo {
    viewportWidth: number
    viewportHeight: number
    orientation: BrowserOrientation
    supportsPrimaryHover: boolean
    isTouchDevice: boolean
    lastPointerType: PointerInputType
    shouldUseHoverInteractions: boolean
    presentation: HostPresentation
    isMobileAppWebView: boolean
    isMobilePreview: boolean
    nativeMobileDeviceType?: NativeMobileDeviceType
    isTablet?: boolean
}

const HOVER_INTERACTIONS_DATA_ATTRIBUTE = 'data-memex-hover-interactions'
const HOVER_INTERACTIONS_MEDIA_QUERY = '(any-hover: hover)'

const defaultBrowserDeviceInfo: BrowserDeviceInfo = {
    viewportWidth: 1024,
    viewportHeight: 768,
    orientation: 'landscape',
    supportsPrimaryHover: true,
    isTouchDevice: false,
    lastPointerType: null,
    shouldUseHoverInteractions: true,
    presentation: 'web',
    isMobileAppWebView: false,
    isMobilePreview: false,
    isTablet: false,
}

let currentBrowserDeviceInfo: BrowserDeviceInfo = defaultBrowserDeviceInfo
let cleanupFns: Array<() => void> = []
let subscribers = new Set<() => void>()
let initialized = false
// Center of the activating control, as a share of the visible viewport.
let lastPointerDownViewportY: number | null = null

function isMobilePreview(windowObject: Window): boolean {
    return (
        new URLSearchParams(windowObject.location.search).get(
            'mobilePreview',
        ) === '1'
    )
}

function getOrientation(
    viewportWidth: number,
    viewportHeight: number,
): BrowserOrientation {
    return viewportWidth > viewportHeight ? 'landscape' : 'portrait'
}

export {
    isTabletSizedViewport,
    type NativeMobileDeviceType,
} from '@app/common/features/ui-environment/viewport-size'

export { isNativeAppShell } from './host-environment'

export function shouldIncludeBottomSystemSafeArea(
    deviceInfo:
        | Pick<
              BrowserDeviceInfo,
              'viewportWidth' | 'viewportHeight' | 'isTablet'
          >
        | null
        | undefined,
): boolean {
    if (isNativeAppShell()) {
        return false
    }
    if (deviceInfo == null) {
        return true
    }

    return deviceInfo.isTablet === true
        ? false
        : !isTabletSizedViewport(deviceInfo)
}

function getShouldUseHoverInteractions(windowObject: Window): boolean {
    return windowObject.matchMedia(HOVER_INTERACTIONS_MEDIA_QUERY).matches
}

function readBrowserDeviceInfo(windowObject: Window): BrowserDeviceInfo {
    const viewportWidth = windowObject.innerWidth
    const viewportHeight = windowObject.innerHeight
    const hostEnvironment = getNativeHostEnvironment(windowObject)
    const isTouchDevice =
        hostEnvironment?.presentation === 'web'
            ? false
            : hostEnvironment?.presentation === 'touch'
              ? true
              : isBrowserTouchDevice(windowObject)
    const mobilePreview =
        hostEnvironment?.presentation === 'web'
            ? false
            : isMobilePreview(windowObject)
    const nativeMobileDeviceType = hostEnvironment?.deviceType
    const shouldUseHoverInteractions =
        hostEnvironment?.presentation === 'web'
            ? true
            : hostEnvironment?.presentation === 'touch'
              ? false
              : getShouldUseHoverInteractions(windowObject)

    return {
        viewportWidth,
        viewportHeight,
        orientation: getOrientation(viewportWidth, viewportHeight),
        supportsPrimaryHover: shouldUseHoverInteractions,
        isTouchDevice,
        lastPointerType: null,
        shouldUseHoverInteractions,
        presentation: hostEnvironment?.presentation ?? 'web',
        isMobileAppWebView: hostEnvironment?.capabilities.nativeShell === true,
        isMobilePreview: mobilePreview,
        nativeMobileDeviceType,
        isTablet:
            hostEnvironment == null
                ? isTabletSizedViewport({ viewportWidth, viewportHeight })
                : nativeMobileDeviceType === 'tablet',
    }
}

function syncHoverInteractionRootAttribute(
    windowObject: Window,
    deviceInfo: BrowserDeviceInfo,
): void {
    windowObject.document?.documentElement.toggleAttribute(
        HOVER_INTERACTIONS_DATA_ATTRIBUTE,
        deviceInfo.shouldUseHoverInteractions,
    )
}

function notifySubscribers(): void {
    subscribers.forEach((subscriber) => subscriber())
}

function setBrowserDeviceInfo(
    windowObject: Window,
    nextBrowserDeviceInfo: BrowserDeviceInfo,
): void {
    const didChange =
        JSON.stringify(currentBrowserDeviceInfo) !==
        JSON.stringify(nextBrowserDeviceInfo)

    currentBrowserDeviceInfo = nextBrowserDeviceInfo
    syncHoverInteractionRootAttribute(windowObject, nextBrowserDeviceInfo)

    if (didChange) {
        notifySubscribers()
    }
}

export function initializeBrowserDeviceInfoTracking(): void {
    if (initialized || typeof window === 'undefined') {
        return
    }

    initialized = true

    const updateBrowserDeviceInfo = () => {
        setBrowserDeviceInfo(window, readBrowserDeviceInfo(window))
    }

    updateBrowserDeviceInfo()

    const handleResize = () => updateBrowserDeviceInfo()
    const hoverInteractionMediaQuery = window.matchMedia(
        HOVER_INTERACTIONS_MEDIA_QUERY,
    )
    const handleHoverInteractionCapabilityChange = () =>
        updateBrowserDeviceInfo()

    window.addEventListener('resize', handleResize)

    cleanupFns.push(() => {
        window.removeEventListener('resize', handleResize)
    })

    let clearTriggerTimer: number | undefined
    const clearTrigger = () => {
        window.clearTimeout(clearTriggerTimer)
        lastPointerDownViewportY = null
    }
    const trackTrigger = (event: MouseEvent) => {
        clearTrigger()
        // The window sees a shadow host as event.target in the injected reader.
        const trigger = event
            .composedPath()
            .find(
                (node): node is Element =>
                    node instanceof Element &&
                    node.matches(
                        'button, a[href], [role="button"], [role="menuitem"], [role="combobox"], [aria-haspopup]',
                    ),
            )
        if (!trigger) return
        lastPointerDownViewportY = getTriggerViewportY(trigger)
        // A later programmatic open must not inherit this activation.
        clearTriggerTimer = window.setTimeout(clearTrigger, 0)
    }
    window.addEventListener('pointerdown', trackTrigger, true)
    window.addEventListener('click', trackTrigger, true)
    window.addEventListener('keydown', clearTrigger, true)
    cleanupFns.push(() => {
        clearTrigger()
        window.removeEventListener('pointerdown', trackTrigger, true)
        window.removeEventListener('click', trackTrigger, true)
        window.removeEventListener('keydown', clearTrigger, true)
    })

    if (typeof hoverInteractionMediaQuery.addEventListener === 'function') {
        hoverInteractionMediaQuery.addEventListener(
            'change',
            handleHoverInteractionCapabilityChange,
        )
        cleanupFns.push(() => {
            hoverInteractionMediaQuery.removeEventListener(
                'change',
                handleHoverInteractionCapabilityChange,
            )
        })
    } else if (typeof hoverInteractionMediaQuery.addListener === 'function') {
        hoverInteractionMediaQuery.addListener(
            handleHoverInteractionCapabilityChange,
        )
        cleanupFns.push(() => {
            hoverInteractionMediaQuery.removeListener(
                handleHoverInteractionCapabilityChange,
            )
        })
    }
}

export function getTriggerViewportY(trigger: Element): number | null {
    const rect = trigger.getBoundingClientRect()
    const viewport = window.visualViewport
    const height = viewport?.height ?? window.innerHeight
    if (height <= 0 || rect.height <= 0) return null
    return (rect.top + rect.height / 2 - (viewport?.offsetTop ?? 0)) / height
}

/** The active trigger's viewport center, or null outside an activation. */
export function getLastPointerDownViewportY(): number | null {
    return lastPointerDownViewportY
}

export function getDefaultBrowserDeviceInfo(): BrowserDeviceInfo {
    return defaultBrowserDeviceInfo
}

export function getBrowserDeviceInfoSnapshot(): BrowserDeviceInfo {
    initializeBrowserDeviceInfoTracking()
    return currentBrowserDeviceInfo
}

export function subscribeToBrowserDeviceInfo(
    onStoreChange: () => void,
): () => void {
    initializeBrowserDeviceInfoTracking()
    subscribers.add(onStoreChange)

    return () => {
        subscribers.delete(onStoreChange)
    }
}

export function __resetBrowserDeviceInfoForTests(): void {
    cleanupFns.forEach((cleanup) => cleanup())
    cleanupFns = []
    subscribers = new Set()
    initialized = false
    currentBrowserDeviceInfo = defaultBrowserDeviceInfo
    if (typeof document !== 'undefined') {
        document.documentElement.removeAttribute(
            HOVER_INTERACTIONS_DATA_ATTRIBUTE,
        )
    }
}
