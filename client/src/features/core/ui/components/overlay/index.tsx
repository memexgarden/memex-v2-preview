import {
    useContext,
    useId,
    useLayoutEffect,
    type ComponentType,
    type CSSProperties,
    type ReactNode,
} from 'react'
import { createPortal, flushSync } from 'react-dom'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    OverlayContext,
    OverlayEnvironmentProvider,
    OverlayHoverBoundaryContext,
    useOverlayEnvironment,
    useOverlayHandlers,
} from './context'
import {
    getOverlayStyleTarget,
    MEMEX_POPOUT_PORTAL_ROOT_ATTRIBUTE,
    type OverlayEnvironmentAnchor,
} from './environment'
import {
    getOverlayPosition,
    OverlayLogic,
    OverlayRegistryLogic,
    type OverlayRegistry,
    type OverlayOptions,
} from './logic'

export type {
    Placement,
    OverlayPlacement,
    Strategy,
    OverlayOptions,
} from './logic'
export type { VirtualAnchor } from './environment'
export {
    resolveOverlaySurface,
    resolveOverlayPortalContainer,
    MEMEX_POPOUT_PORTAL_ROOT_ATTRIBUTE,
    type OverlaySurface,
    type OverlayEnvironmentAnchor,
} from './environment'
export { OverlayHoverBoundaryContext } from './context'
export { getOverlayPosition, getOverlayStyleTarget }
export {
    OverlayContext,
    OverlayEnvironmentProvider,
    useOverlayHandlers,
    type OverlayHandlers,
} from './context'

export function OverlayRegistryProvider({
    registry,
    children,
}: {
    registry: OverlayRegistry
    children: ReactNode
}) {
    const inputs1 = { registry }
    const { logic } = useLogic({
        LogicClass: OverlayRegistryLogic,
        deps: {},
        inputs: inputs1,
    })
    return (
        <OverlayContext.Provider
            value={{
                registerOverlay: logic.registerOverlay,
                unregisterOverlay: logic.unregisterOverlay,
                getOverlayZIndex: registry.getOverlayZIndex
                    ? logic.getOverlayZIndex
                    : undefined,
                shouldHandleEscape: logic.shouldHandleEscape,
            }}
        >
            {children}
        </OverlayContext.Provider>
    )
}

/**
 * `createPortal` into another document or shadow root. Overlays rendered in
 * the portal resolve their environment from its target, not from the React
 * root that renders the portal.
 */
export function createOverlayEnvironmentPortal(
    children: ReactNode,
    target: OverlayEnvironmentAnchor,
    key?: string,
) {
    return createPortal(
        <OverlayEnvironmentProvider anchor={target}>
            {children}
        </OverlayEnvironmentProvider>,
        target,
        key,
    )
}

export interface OverlayBindingOptions extends OverlayOptions {
    kind?:
        | 'popover'
        | 'preview-card'
        | 'menu'
        | 'select'
        | 'combobox'
        | 'tooltip'
        | 'dialog'
        | 'alert-dialog'
        | 'sheet'
        | 'drawer'
        | 'toast'
    inline?: boolean
}

export function useOverlay(options: OverlayBindingOptions) {
    const generatedId = `memex-overlay-${useId()}`
    const handlers = useOverlayHandlers()
    const hoverBoundary = useContext(OverlayHoverBoundaryContext)
    const environmentAnchor = useOverlayEnvironment()
    const deps = {
        ...options,
        environmentAnchor,
        closeOnFocusOut: options.closeOnFocusOut ?? options.kind === 'menu',
        disableOverlayRegistration:
            options.disableOverlayRegistration ??
            (options.kind === 'tooltip' ||
                options.kind === 'toast' ||
                options.onClose == null),
        overlayId: options.overlayId ?? generatedId,
        overlayHandlers: options.overlayHandlers ?? handlers,
        registerHoverBoundary:
            options.registerHoverBoundary ??
            hoverBoundary?.registerHoverBoundary,
    }
    const inputs2 = { ...deps, flushSync }
    const { logic, state } = useLogic({
        LogicClass: OverlayLogic,
        deps: {},
        inputs: inputs2,
    })
    // Effect: after every commit and before paint, syncs the overlay's DOM state (focus capture, overlay registry and z-index, outside-press and frame listeners, portal container) with its open state, and reconnects after StrictMode's disconnect.
    useLayoutEffect(() => logic.reconcile())
    // Effect: releases the overlay's document listeners, registry entry, timers and focus capture when the owning component unmounts.
    useLayoutEffect(() => logic.disconnect, [logic])
    const zIndex = options.zIndex ?? state.stackZIndex ?? 2147483647
    // The in-page popout root sits in a fixed shadow host with no width, so
    // it cannot give a portal its width.
    const isInPopoutRoot =
        state.portalContainer != null &&
        'hasAttribute' in state.portalContainer &&
        state.portalContainer.hasAttribute(MEMEX_POPOUT_PORTAL_ROOT_ATTRIBUTE)
    const isOpen = options.isOpen !== false && state.open
    // The coss drawer backdrop is `absolute inset-0` on iOS, so it takes the
    // size of its portal. The origin portal below has no height, so a drawer
    // gets a portal that covers the viewport, in every portal root. That
    // portal takes taps only while the drawer is open.
    const isViewportDrawerPortal = options.kind === 'drawer'
    const modal =
        state.surface === 'owned' &&
        ['dialog', 'alert-dialog', 'sheet', 'drawer', 'select'].includes(
            options.kind ?? '',
        )
    return {
        rootProps: {
            open: isOpen,
            onOpenChange: logic.onOpenChange,
        },
        modalProps: { modal },
        modal,
        positionProps: {
            ...getOverlayPosition(options.placement ?? 'bottom-start'),
            sideOffset: options.offset ?? 10,
        },
        portalProps: {
            container: options.inline
                ? state.inlinePortalContainer
                : state.portalContainer,
            style: options.inline
                ? { display: 'contents' as const }
                : isViewportDrawerPortal
                  ? {
                        position: 'fixed' as const,
                        inset: 0,
                        zIndex,
                        isolation: 'isolate' as const,
                        pointerEvents: isOpen
                            ? ('auto' as const)
                            : ('none' as const),
                    }
                  : {
                        // At the origin, as Base UI's own portal is: an in-flow
                        // container sits at the end of the document, so a popup
                        // that is not positioned yet overflows it and adds page
                        // scrollbars for a frame. Full width, so a popup sizes
                        // to its content as in an in-flow container. In the
                        // in-page popout root the viewport gives that width.
                        position: 'absolute' as const,
                        top: 0,
                        left: 0,
                        ...(isInPopoutRoot ? { width: '100vw' } : { right: 0 }),
                        contain:
                            state.surface === 'injected' &&
                            (options.kind === 'tooltip' ||
                                options.kind === 'popover')
                                ? 'layout'
                                : undefined,
                        zIndex,
                        isolation: 'isolate' as const,
                        pointerEvents: 'auto' as const,
                    },
        },
        popupProps: {
            ref: logic.setPopupElement,
            'data-overlay-id': deps.overlayId,
            onMouseDown: logic.stopMouseDownPropagation,
        },
        focusProps: { finalFocus: logic.finalFocus },
        /** Spread on the backdrop: a press and click on it dismisses. */
        backdropProps: {
            onPointerDownCapture: logic.backdrop.onPointerDownCapture,
            onClick: logic.backdrop.onClick,
        },
        menuPopupProps: { onKeyDownCapture: logic.onKeyDown },
        inline: options.inline ?? false,
        logic,
        state,
        overlayId: deps.overlayId,
        themeStyle: {},
        zIndex: options.zIndex ?? state.stackZIndex ?? 2147483647,
    }
}

/**
 * Compatibility wrapper, to be removed: the overlay environment now comes
 * from the OverlayEnvironmentProvider of the React root, so this renders its
 * children at once. It still renders the local portal container of an inline
 * overlay; the popup waits for that container, the trigger does not.
 */
export function OverlayEnvironment({
    overlay,
    children,
}: {
    overlay: ReturnType<typeof useOverlay>
    children: ReactNode
}) {
    const { setInlinePortalElement } = overlay.logic
    return (
        <>
            {overlay.inline && (
                <div
                    ref={setInlinePortalElement}
                    data-memex-inline-portal="true"
                    style={{ display: 'contents' }}
                />
            )}
            {children}
        </>
    )
}

export interface OverlayPortalComponentProps {
    container?: HTMLElement | ShadowRoot | null
    style?: CSSProperties
    keepMounted?: boolean
    children?: ReactNode
}

export function OverlayPortal({
    overlay,
    portal: Portal,
    children,
    inline = false,
    keepMounted = false,
}: {
    overlay: ReturnType<typeof useOverlay>
    portal: ComponentType<OverlayPortalComponentProps>
    children: ReactNode
    inline?: boolean
    keepMounted?: boolean
}) {
    const { setInlinePortalElement } = overlay.logic
    const container = inline
        ? overlay.state.inlinePortalContainer
        : overlay.state.portalContainer
    return (
        <>
            {inline && (
                <div
                    ref={setInlinePortalElement}
                    data-memex-inline-portal="true"
                    style={{ all: 'initial', display: 'contents' }}
                />
            )}
            {container != null && (
                <Portal
                    container={container}
                    style={{
                        ...overlay.themeStyle,
                        ...(inline ? { display: 'contents' } : {}),
                    }}
                    {...(keepMounted ? { keepMounted: true } : {})}
                >
                    {/* The portal can cross into another document or shadow root. */}
                    <OverlayEnvironmentProvider anchor={container}>
                        {children}
                    </OverlayEnvironmentProvider>
                </Portal>
            )}
        </>
    )
}
