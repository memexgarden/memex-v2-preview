import type { OverlayHandlers } from './context'
import { Logic } from '@app/common/features/core/logic/logic'
import {
    resolveOverlayPortalContainer,
    resolveOverlaySurface,
    type OverlaySurface,
    type OverlayEnvironmentAnchor,
    type OverlayEnvironmentOptions,
} from './environment'
import { OverlayBackdrop } from './backdrop'
import type { Placement, Strategy } from './placement'
export { OverlayRegistryLogic, type OverlayRegistry } from './registry-logic'
export {
    getOverlayPosition,
    type Placement,
    type OverlayPlacement,
    type Strategy,
} from './placement'

export interface OverlayOptions extends OverlayEnvironmentOptions {
    isOpen?: boolean
    onClose?: () => void
    overlayId?: string
    disableOverlayRegistration?: boolean
    overlayHandlers?: OverlayHandlers | null
    registerOverlay?: OverlayHandlers['registerOverlay']
    unregisterOverlay?: OverlayHandlers['unregisterOverlay']
    closeOnClickOutside?: boolean
    placement?: Placement
    strategy?: Strategy
    offset?: number
    width?: number | string
    height?: number | string
    zIndex?: number
    className?: string
    onSurfaceElementChange?: (element: HTMLElement | null) => void
    registerHoverBoundary?: (element: HTMLElement) => () => void
    restoreFocus?: boolean
    closeOnFocusOut?: boolean
    keepOpenOnOtherOverlayPress?: boolean
    shouldClose?: () => boolean
    deferClose?: boolean
}

interface OverlayDependencies extends OverlayOptions {
    overlayId: string
    /** From the nearest OverlayEnvironmentProvider; null in server rendering. */
    environmentAnchor: OverlayEnvironmentAnchor | null
    /** `flushSync` of react-dom, so that a close commits before focus moves. */
    flushSync: <R>(fn: () => R) => R
}

export interface OverlayState {
    open: boolean
    restoreFocus: boolean
    portalContainer: HTMLElement | ShadowRoot | null
    stackZIndex: number | undefined
    surface: OverlaySurface
    inlinePortalContainer: HTMLDivElement | null
}

interface OpenChangeDetails {
    reason: string
    event: Event
    cancel: () => void
}

const openOverlays: OverlayLogic[] = []
const dismissedEvents = new WeakSet<Event>()

function getActiveElement(root: Document | ShadowRoot): Element | null {
    let element = root.activeElement
    while (element?.shadowRoot?.activeElement)
        element = element.shadowRoot.activeElement
    return element
}

function containsFocus(container: Element, element: Element): boolean {
    if (container.contains(element)) return true
    const root = element.getRootNode()
    return 'host' in root && containsFocus(container, (root as ShadowRoot).host)
}

interface OverlayFocusSession {
    opener: HTMLElement
    root: Document | ShadowRoot
    popup: HTMLElement | null
    allowed: boolean
    closing?: boolean
}

export class OverlayLogic extends Logic<
    object & { initialInputs: OverlayDependencies },
    OverlayState
> {
    private popupElement: HTMLDivElement | null = null
    private registeredHandlers: OverlayHandlers | null = null
    private registeredId: string | null = null
    private outsideDocument: Document | null = null
    private unregisterHoverBoundary: (() => void) | null = null
    private hoverBoundary: OverlayOptions['registerHoverBoundary']
    private closing = false
    private deferredClose: ReturnType<typeof setTimeout> | null = null
    private focusSession: OverlayFocusSession | null = null
    private focusOpen = false
    private connected = false
    private pointerDismissal = false
    private frameDocuments = new Set<Document>()
    private frameRoot: Document | ShadowRoot | HTMLElement | null = null
    private synchronizedOpen: boolean
    readonly backdrop = new OverlayBackdrop((event) =>
        this.requestDismiss(event),
    )

    constructor(deps: object & { initialInputs: OverlayDependencies }) {
        const props = deps.initialInputs
        const portalContainer = resolveOverlayPortalContainer(
            props,
            props.environmentAnchor,
        )
        super({
            deps,
            initialState: {
                open: props.isOpen !== false,
                restoreFocus: props.restoreFocus !== false,
                portalContainer,
                stackZIndex: undefined,
                surface: resolveOverlaySurface(
                    portalContainer,
                    props,
                    props.environmentAnchor,
                ),
                inlinePortalContainer: null,
            },
        })
        this.synchronizedOpen = props.isOpen !== false
    }

    setInlinePortalElement = (element: HTMLDivElement | null): void => {
        this.setState({ inlinePortalContainer: element })
    }

    setPopupElement = (element: HTMLDivElement | null): void => {
        if (this.popupElement === element) return
        this.popupElement?.removeEventListener('load', this.onFrameLoad, true)
        this.unregisterHoverBoundary?.()
        this.unregisterHoverBoundary = null
        this.popupElement = element
        element?.addEventListener('load', this.onFrameLoad, true)
        if (element) {
            this.captureFocus(element)
            if (this.focusSession) this.focusSession.popup = element
        }
        this.currentInputs.onSurfaceElementChange?.(element)
        this.syncHoverBoundary()
        this.syncFrameEscape()
    }

    /**
     * The node the overlay's trigger renders under: an explicit `shadowRoot`,
     * else the anchor of the nearest OverlayEnvironmentProvider.
     */
    private getTriggerAnchor(): OverlayEnvironmentAnchor | null {
        return (
            this.currentInputs.shadowRoot ??
            this.currentInputs.environmentAnchor
        )
    }

    /**
     * Runs after each commit of the owning component, once the hook has passed
     * the latest inputs. It reads more than the inputs (the open state, the
     * portal root that appears after the first render, the registry's z-index
     * and the reconnect after a disconnect), so it is not limited to input
     * changes.
     */
    reconcile = (): void => {
        if (this.signal.aborted) return
        this.connected = true
        const wasOpen = this.synchronizedOpen
        const deps = this.currentInputs
        this.synchronizedOpen = deps.isOpen !== false
        if (deps.isOpen !== false && !wasOpen) {
            this.closing = false
            this.setState({
                open: true,
                restoreFocus: deps.restoreFocus !== false,
            })
        } else if (deps.isOpen === false) {
            this.setState({ open: false })
        }
        const active = deps.isOpen !== false && this.state.open
        if (!active && this.focusOpen) this.restoreFocus()
        if (active && !this.focusOpen && this.focusSession?.closing)
            this.focusSession = null
        const triggerAnchor = this.getTriggerAnchor()
        if (active && !this.focusOpen && triggerAnchor)
            this.captureFocus(triggerAnchor)
        this.focusOpen = active
        const handlers =
            !active || deps.disableOverlayRegistration
                ? null
                : (deps.overlayHandlers ?? null)
        const register = deps.registerOverlay ?? handlers?.registerOverlay
        const unregister = deps.unregisterOverlay ?? handlers?.unregisterOverlay
        if (
            !active ||
            deps.disableOverlayRegistration ||
            register !== this.registeredHandlers?.registerOverlay ||
            unregister !== this.registeredHandlers?.unregisterOverlay ||
            deps.overlayId !== this.registeredId
        ) {
            this.unregister()
            if (
                active &&
                !deps.disableOverlayRegistration &&
                register &&
                unregister
            ) {
                this.registeredHandlers = {
                    registerOverlay: register,
                    unregisterOverlay: unregister,
                    getOverlayZIndex: handlers?.getOverlayZIndex,
                    shouldHandleEscape: handlers?.shouldHandleEscape,
                }
                this.registeredId = deps.overlayId
                register(deps.overlayId, this.close)
            }
        }
        const stackIndex = openOverlays.indexOf(this)
        if (active && !deps.disableOverlayRegistration && stackIndex < 0)
            openOverlays.push(this)
        if ((!active || deps.disableOverlayRegistration) && stackIndex >= 0)
            openOverlays.splice(stackIndex, 1)
        const portalContainer = resolveOverlayPortalContainer(
            deps,
            deps.environmentAnchor,
        )
        this.setState({
            portalContainer,
            surface: resolveOverlaySurface(
                portalContainer,
                deps,
                deps.environmentAnchor,
            ),
            stackZIndex:
                handlers?.getOverlayZIndex?.(deps.overlayId) ??
                this.state.stackZIndex,
        })
        const outsideDocument =
            active && deps.closeOnClickOutside !== false
                ? (portalContainer?.ownerDocument ?? null)
                : null
        if (outsideDocument !== this.outsideDocument) {
            this.unbindOutside()
            this.outsideDocument = outsideDocument
            outsideDocument?.addEventListener(
                'pointerdown',
                this.onOutsidePress,
                true,
            )
        }
        this.syncHoverBoundary()
        this.syncFrameEscape()
    }

    private syncFrameEscape = (): void => {
        const documents = new Set<Document>()
        let frameRoot: Document | ShadowRoot | HTMLElement | null = null
        const collectFrames = (root: ParentNode): void => {
            for (const frame of root.querySelectorAll('iframe')) {
                const frameDocument = frame.contentDocument
                if (!frameDocument || documents.has(frameDocument)) continue
                documents.add(frameDocument)
                collectFrames(frameDocument)
            }
        }
        if (
            this.connected &&
            this.focusOpen &&
            !this.currentInputs.disableOverlayRegistration &&
            this.popupElement
        ) {
            const triggerRoot = this.getTriggerAnchor()?.getRootNode()
            frameRoot =
                triggerRoot && 'host' in triggerRoot
                    ? (triggerRoot as ShadowRoot)
                    : this.state.surface === 'owned'
                      ? this.popupElement.ownerDocument
                      : this.popupElement
            collectFrames(frameRoot)
            collectFrames(this.popupElement)
        }
        if (frameRoot !== this.frameRoot) {
            this.frameRoot?.removeEventListener('load', this.onFrameLoad, true)
            this.frameRoot = frameRoot
            frameRoot?.addEventListener('load', this.onFrameLoad, true)
        }
        for (const frameDocument of this.frameDocuments) {
            if (!documents.has(frameDocument)) {
                frameDocument.removeEventListener(
                    'keydown',
                    this.onFrameEscape,
                    true,
                )
                frameDocument.removeEventListener(
                    'load',
                    this.onFrameLoad,
                    true,
                )
            }
        }
        for (const frameDocument of documents) {
            if (!this.frameDocuments.has(frameDocument)) {
                frameDocument.addEventListener(
                    'keydown',
                    this.onFrameEscape,
                    true,
                )
                frameDocument.addEventListener('load', this.onFrameLoad, true)
            }
        }
        this.frameDocuments = documents
    }

    private onFrameLoad = (event: Event): void => {
        if ((event.target as Node | null)?.nodeName === 'IFRAME') {
            this.syncFrameEscape()
        }
    }

    private onFrameEscape = (event: globalThis.KeyboardEvent): void => {
        if (
            event.key !== 'Escape' ||
            event.defaultPrevented ||
            this.registeredHandlers?.shouldHandleEscape?.() === false ||
            !this.isTopOverlay()
        )
            return
        event.preventDefault()
        event.stopPropagation()
        this.close()
    }

    /**
     * Remembers the element focused before the overlay opened, so closing can
     * return focus to it. Runs when the overlay opens, with the trigger's
     * anchor, and when the popup mounts.
     */
    private captureFocus(
        element: HTMLElement | OverlayEnvironmentAnchor,
    ): void {
        const ownerDocument = element.ownerDocument
        if (
            this.focusSession ||
            this.currentInputs.isOpen === false ||
            !this.state.open ||
            !ownerDocument
        )
            return
        const node = element.getRootNode()
        const root = 'host' in node ? (node as ShadowRoot) : ownerDocument
        const documentActiveElement = getActiveElement(ownerDocument)
        const opener =
            'host' in root && documentActiveElement === root.host
                ? getActiveElement(root)
                : documentActiveElement
        if (
            !opener ||
            opener === ownerDocument.body ||
            opener === ownerDocument.documentElement ||
            !('focus' in opener) ||
            (this.popupElement && containsFocus(this.popupElement, opener))
        )
            return
        const { environmentAnchor } = this.currentInputs
        const container = resolveOverlayPortalContainer(
            this.currentInputs,
            environmentAnchor,
        )
        const surface = resolveOverlaySurface(
            container,
            this.currentInputs,
            environmentAnchor,
        )
        // The element the Memex React root renders into, when it is not a
        // shadow root: focus inside it is Memex UI, not the host page.
        const triggerAnchor = this.getTriggerAnchor()
        const uiRegion =
            triggerAnchor?.nodeType === 1 ? (triggerAnchor as Element) : null
        const owned =
            ('host' in root && opener.getRootNode() === root) ||
            (uiRegion != null &&
                uiRegion !== ownerDocument.body &&
                uiRegion !== ownerDocument.documentElement &&
                containsFocus(uiRegion, opener)) ||
            opener.closest(
                '[data-memex-button], [data-memex-overlay], [data-memex-popout], [data-memex-popout-portal-root], #memex-in-page-ui-host',
            ) != null
        const event = ownerDocument.defaultView?.event
        const keyboardOpened =
            event?.isTrusted &&
            (event.type === 'keydown' ||
                event.type === 'keyup' ||
                (event.type === 'click' &&
                    'detail' in event &&
                    event.detail === 0))
        this.focusSession = {
            opener: opener as HTMLElement,
            root,
            popup: this.popupElement,
            allowed: surface === 'owned' || owned || Boolean(keyboardOpened),
        }
        this.pointerDismissal = false
    }

    private restoreFocus(): void {
        const session = this.focusSession
        if (!session) return
        session.closing = true
        const restore = () => {
            if (
                this.focusSession !== session ||
                (this.connected && this.focusOpen)
            )
                return
            this.focusSession = null
            this.pointerDismissal = false
            if (
                !session.allowed ||
                !session.popup ||
                this.currentInputs.restoreFocus === false ||
                !this.state.restoreFocus ||
                !session.opener.isConnected
            )
                return
            const ownerDocument = session.opener.ownerDocument
            if (!ownerDocument.hasFocus()) return
            const activeElement = getActiveElement(ownerDocument)
            const rootActiveElement = getActiveElement(session.root)
            const active =
                'host' in session.root && activeElement === session.root.host
                    ? (rootActiveElement ?? activeElement)
                    : activeElement
            if (
                active &&
                active !== ownerDocument.body &&
                active !== ownerDocument.documentElement &&
                !containsFocus(session.popup, active)
            )
                return
            if (
                openOverlays.some(
                    (overlay) =>
                        overlay !== this &&
                        overlay.popupElement?.isConnected &&
                        overlay.popupElement.ownerDocument === ownerDocument &&
                        !containsFocus(overlay.popupElement, session.opener),
                )
            )
                return
            session.opener.focus({ preventScroll: true })
        }
        const event = session.opener.ownerDocument.defaultView?.event
        if (
            this.pointerDismissal ||
            (event &&
                ['mousedown', 'pointerdown', 'touchstart'].includes(event.type))
        )
            setTimeout(restore, 0)
        else queueMicrotask(restore)
    }

    private syncHoverBoundary(): void {
        if (
            this.hoverBoundary === this.currentInputs.registerHoverBoundary &&
            this.unregisterHoverBoundary &&
            this.currentInputs.isOpen !== false &&
            this.state.open
        )
            return
        this.unregisterHoverBoundary?.()
        this.hoverBoundary = this.currentInputs.registerHoverBoundary
        this.unregisterHoverBoundary =
            this.popupElement &&
            this.currentInputs.isOpen !== false &&
            this.state.open
                ? (this.hoverBoundary?.(this.popupElement) ?? null)
                : null
    }

    private unregister(): void {
        if (this.registeredId)
            this.registeredHandlers?.unregisterOverlay(this.registeredId)
        this.registeredHandlers = null
        this.registeredId = null
    }

    private unbindOutside(): void {
        this.outsideDocument?.removeEventListener(
            'pointerdown',
            this.onOutsidePress,
            true,
        )
        this.outsideDocument = null
    }

    disconnect = (): void => {
        this.connected = false
        this.syncFrameEscape()
        this.restoreFocus()
        this.unregister()
        this.unbindOutside()
        this.unregisterHoverBoundary?.()
        this.unregisterHoverBoundary = null
        const index = openOverlays.indexOf(this)
        if (index >= 0) openOverlays.splice(index, 1)
        if (this.deferredClose != null) clearTimeout(this.deferredClose)
    }

    close = (): void => {
        if (
            this.closing ||
            this.currentInputs.isOpen === false ||
            !this.currentInputs.onClose ||
            this.currentInputs.shouldClose?.() === false
        )
            return
        const deferClose = this.currentInputs.deferClose !== false
        this.closing = !deferClose
        this.currentInputs.flushSync(() => {
            if (!deferClose) this.setState({ open: false })
            this.currentInputs.onClose?.()
        })
    }

    isTopOverlay = (): boolean => {
        const getZIndex = this.registeredHandlers?.getOverlayZIndex
        return getZIndex
            ? getZIndex(this.currentInputs.overlayId) ===
                  getZIndex(`${this.currentInputs.overlayId}-next`) - 1
            : openOverlays[openOverlays.length - 1] === this
    }

    private isInsideOverlay(event: Event, focusOut = false): boolean {
        const nodes = focusOut
            ? [(event as FocusEvent).relatedTarget]
            : [event.target, ...event.composedPath()]
        const getZIndex = this.registeredHandlers?.getOverlayZIndex
        return nodes.some((node) => {
            if (node == null || !('nodeType' in node)) return false
            const element = node as Element
            const overlayId = element.getAttribute?.('data-overlay-id')
            const role = element.getAttribute?.('role')
            const isBackdrop =
                element.getAttribute?.('data-memex-overlay') === 'true' &&
                role !== 'dialog' &&
                role !== 'alertdialog'
            return (
                this.popupElement?.contains(element) ||
                this.currentInputs.targetRef?.contains(element) ||
                (overlayId &&
                    overlayId !== this.currentInputs.overlayId &&
                    !isBackdrop &&
                    (getZIndex
                        ? getZIndex(overlayId) >
                          getZIndex(this.currentInputs.overlayId)
                        : !focusOut &&
                          this.currentInputs.keepOpenOnOtherOverlayPress))
            )
        })
    }

    requestDismiss = (event: Event): void => {
        if (!this.isTopOverlay() || dismissedEvents.has(event)) return
        dismissedEvents.add(event)
        this.close()
    }

    private protectNextClick(event: Event): void {
        if (
            !event
                .composedPath()
                .some(
                    (node) =>
                        'getAttribute' in node &&
                        (node as Element).getAttribute('data-memex-overlay') ===
                            'true',
                )
        )
            return
        const ownerDocument = this.state.portalContainer?.ownerDocument
        if (!ownerDocument) return
        const markClick = (click: Event): void => {
            dismissedEvents.add(click)
            const target = click.composedPath()[0]
            if (
                target &&
                'getAttribute' in target &&
                (target as Element).getAttribute('data-memex-overlay') ===
                    'true'
            )
                click.stopPropagation()
            ownerDocument.removeEventListener('click', markClick, true)
            clearTimeout(timer)
        }
        ownerDocument.addEventListener('click', markClick, {
            once: true,
            capture: true,
        })
        const timer = setTimeout(
            () => ownerDocument.removeEventListener('click', markClick, true),
            1000,
        )
    }

    private onOutsidePress = (event: Event): void => {
        if (
            this.isInsideOverlay(event) ||
            !this.isTopOverlay() ||
            dismissedEvents.has(event)
        )
            return
        this.pointerDismissal = true
        this.protectNextClick(event)
        if (
            event
                .composedPath()
                .some(
                    (node) =>
                        'getAttribute' in node &&
                        (node as Element).getAttribute('data-memex-button') ===
                            'true',
                )
        ) {
            dismissedEvents.add(event)
            if (this.deferredClose != null) clearTimeout(this.deferredClose)
            this.deferredClose = setTimeout(() => {
                this.deferredClose = null
                this.close()
            }, 0)
            return
        }
        this.requestDismiss(event)
    }

    onOpenChange = (open: boolean, details: OpenChangeDetails): void => {
        if (open) return
        if (
            details.reason === 'outside-press' ||
            (details.reason === 'escape-key' && this.registeredHandlers) ||
            (!this.currentInputs.disableOverlayRegistration &&
                !this.isTopOverlay()) ||
            (details.reason === 'focus-out' &&
                (!this.currentInputs.closeOnFocusOut ||
                    this.isInsideOverlay(details.event, true)))
        ) {
            details.cancel()
            return
        }
        // A drawer finishes a swipe from where it was released once its owner
        // closes it, and returns by itself if it stays open. Canceling would
        // snap it back to fully open before the close animation.
        if (details.reason !== 'swipe') details.cancel()
        if (details.reason === 'focus-out')
            this.setState({ restoreFocus: false })
        this.close()
    }

    onKeyDown = (event: { key: string; stopPropagation(): void }): void => {
        if (event.key !== 'Tab' || !this.isTopOverlay()) return
        event.stopPropagation()
        this.currentInputs.flushSync(() =>
            this.setState({ restoreFocus: false }),
        )
        this.currentInputs.targetRef?.focus({ preventScroll: true })
        this.close()
    }

    stopMouseDownPropagation = (event: { stopPropagation(): void }): void =>
        event.stopPropagation()

    finalFocus = (): HTMLElement | false => false
}
