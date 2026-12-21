export const MEMEX_POPOUT_PORTAL_ROOT_ATTRIBUTE =
    'data-memex-popout-portal-root'

export interface VirtualAnchor {
    getBoundingClientRect: () => DOMRect
    getClientRects?: () => DOMRectList | DOMRect[]
    contextElement?: Element
}

export interface OverlayEnvironmentOptions {
    portalContainer?: HTMLElement | ShadowRoot
    portalToDocumentBody?: boolean
    shadowRoot?: ShadowRoot
    targetRef?: HTMLElement | null
    virtualReference?: VirtualAnchor | null
    documentSurface?: OverlaySurface
    containHostPageEvents?: boolean
}

export type OverlaySurface = 'owned' | 'injected'

/**
 * The node a React root or a portal renders into: the element passed to
 * `createRoot`, or a portal's target element or shadow root.
 */
export type OverlayEnvironmentAnchor = Element | ShadowRoot

export function resolveOverlaySurface(
    container: HTMLElement | ShadowRoot | null,
    options: OverlayEnvironmentOptions,
    anchor: OverlayEnvironmentAnchor | null,
): OverlaySurface {
    if (options.documentSurface === 'injected') return 'injected'
    if (!container || options.shadowRoot) return 'injected'
    if (
        'host' in container.getRootNode() ||
        (anchor && 'host' in anchor.getRootNode())
    )
        return 'injected'
    const ownerDocument = container.ownerDocument
    if (ownerDocument.getElementById('memex-in-page-ui-host')) return 'injected'
    const ownerWindow = ownerDocument.defaultView
    if (ownerWindow && ownerWindow !== ownerWindow.top) {
        try {
            return ownerWindow.frameElement?.getAttribute(
                'data-memex-owned-document',
            ) === 'true'
                ? 'owned'
                : 'injected'
        } catch {
            return 'injected'
        }
    }
    if (anchor && anchor.ownerDocument !== ownerDocument) return 'injected'
    return (
        options.documentSurface ??
        (options.containHostPageEvents ? 'injected' : 'owned')
    )
}

export function resolveOverlayPortalContainer(
    {
        portalContainer,
        shadowRoot,
        targetRef,
        virtualReference,
        portalToDocumentBody,
    }: OverlayEnvironmentOptions,
    anchor: OverlayEnvironmentAnchor | null,
): HTMLElement | ShadowRoot | null {
    if (portalContainer) {
        return portalContainer
    }
    const element: Node | null | undefined =
        targetRef ?? virtualReference?.contextElement ?? anchor
    // Without an element there is no DOM yet: server rendering.
    const ownerDocument = element?.ownerDocument ?? null
    if (portalToDocumentBody) return ownerDocument?.body ?? null
    const root = shadowRoot ?? element?.getRootNode()
    if (root && 'host' in root) {
        return (
            (root as ShadowRoot).querySelector<HTMLElement>(
                `[${MEMEX_POPOUT_PORTAL_ROOT_ATTRIBUTE}="true"]`,
            ) ?? (root as ShadowRoot)
        )
    }
    return ownerDocument?.body ?? null
}

export function getOverlayStyleTarget(
    container: HTMLElement | ShadowRoot,
): HTMLElement | ShadowRoot {
    const root = container.getRootNode()
    return 'host' in root ? (root as ShadowRoot) : container.ownerDocument.head
}
