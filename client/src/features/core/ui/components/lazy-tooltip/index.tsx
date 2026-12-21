import {
    Children,
    Fragment,
    isValidElement,
    // oxlint-disable-next-line stack/no-component-state -- One flag per tooltip; a Logic per tooltip would cost more than the tooltip it defers.
    useState,
    type FocusEvent,
    type PointerEvent,
    type ReactNode,
} from 'react'
import { flushSync } from 'react-dom'
import {
    Tooltip,
    TooltipCreateHandle,
    TooltipPopup,
    TooltipPrimitive,
} from '@/features/core/ui/coss/tooltip'
import {
    useOverlay,
    type Placement,
} from '@/features/core/ui/components/overlay'

type TooltipHandle = ReturnType<typeof TooltipCreateHandle>
type PopupProps = Parameters<typeof TooltipPopup>[0]

interface LazyTooltipArming {
    handle: TooltipHandle
    armed: boolean
    /**
     * The trigger that keyboard focus armed. Base UI did not see that focus,
     * so the root opens on this trigger as it mounts.
     */
    focusedTriggerId: string | null
}

export interface LazyTooltipProps extends Omit<
    TooltipPrimitive.Trigger.Props,
    'handle' | 'payload' | 'content'
> {
    /** The popup text or content. */
    content: ReactNode
    /** Same as `useOverlay`'s `placement`; default `bottom-start`. */
    placement?: Placement | undefined
    /** Same as `useOverlay`'s `offset`; default 10. */
    offset?: number | undefined
    /** Override the side that `placement` gives. */
    side?: PopupProps['side'] | undefined
    /** Override the alignment that `placement` gives. */
    align?: PopupProps['align'] | undefined
    /** Override the distance that `offset` gives. */
    sideOffset?: PopupProps['sideOffset'] | undefined
    /**
     * For long quoted content: keeps its line breaks and wraps at 28 rem, and
     * scrolls past 20 rem high. The positioner still caps it at the viewport.
     */
    multiline?: boolean | undefined
    /** A portal root that wins over the overlay environment's container. */
    portalContainer?: HTMLElement | ShadowRoot | null | undefined
    disableHoverablePopup?: boolean | undefined
    trackCursorAxis?: TooltipPrimitive.Root.Props['trackCursorAxis'] | undefined
}

function createArming(): LazyTooltipArming {
    return {
        handle: TooltipCreateHandle(),
        armed: false,
        focusedTriggerId: null,
    }
}

function hasTooltipContent(content: ReactNode): boolean {
    if (content == null || typeof content === 'boolean') return false
    if (typeof content === 'string') return content.trim().length > 0
    if (isValidElement<{ children?: ReactNode }>(content)) {
        return (
            content.type !== Fragment ||
            hasTooltipContent(content.props.children)
        )
    }
    return Children.toArray(content).some((child) =>
        typeof child === 'string' || isValidElement(child)
            ? hasTooltipContent(child)
            : true,
    )
}

/**
 * Arms on a mouse or pen entering the trigger. The root mounts in the same
 * task, before the browser sends `mouseenter`, so Base UI sees this entry
 * and runs its own open delay. Touch never opens a tooltip, so it never arms.
 */
function armOnPointerEnter(
    event: PointerEvent<HTMLElement>,
    arming: LazyTooltipArming,
    setArming: (arming: LazyTooltipArming) => void,
): void {
    if (arming.armed || event.pointerType === 'touch') return
    flushSync(() => setArming({ ...arming, armed: true }))
}

/**
 * Arms on keyboard focus (`:focus-visible`), the only focus that opens a
 * Base UI tooltip. A tap or click focus does not arm.
 */
function armOnFocus(
    event: FocusEvent<HTMLElement>,
    arming: LazyTooltipArming,
    setArming: (arming: LazyTooltipArming) => void,
): void {
    if (arming.armed) return
    const target = event.target
    if (!(target instanceof Element) || !target.matches(':focus-visible'))
        return
    const triggerId = event.currentTarget.id
    flushSync(() =>
        setArming({
            ...arming,
            armed: true,
            focusedTriggerId: triggerId.length > 0 ? triggerId : null,
        }),
    )
}

/**
 * A tooltip that mounts its root and popup only when the trigger is first
 * hovered or keyboard-focused. Until then only the trigger renders, as a
 * detached Base UI trigger, so its element never remounts. Hover delay,
 * closing and the shared delay group of the root's `TooltipProvider` stay
 * Base UI's. A controlled or programmatically opened tooltip keeps the coss
 * parts, which mount at once.
 *
 * Takes the props of `TooltipTrigger` (`render`, `delay`, `closeDelay`,
 * `disabled`, ...) and positions the popup like `useOverlay`.
 */
export function LazyTooltip({
    content,
    placement,
    offset,
    side,
    align,
    sideOffset,
    multiline,
    portalContainer,
    disableHoverablePopup,
    trackCursorAxis,
    onPointerEnter,
    onFocus,
    ...triggerProps
}: LazyTooltipProps) {
    const [arming, setArming] = useState(createArming)
    const popupContent = hasTooltipContent(content) ? content : null
    const canArm =
        popupContent != null && !arming.armed && triggerProps.disabled !== true
    return (
        <>
            <TooltipPrimitive.Trigger
                data-slot="tooltip-trigger"
                {...triggerProps}
                handle={arming.handle}
                onPointerEnter={(event) => {
                    onPointerEnter?.(event)
                    if (canArm) armOnPointerEnter(event, arming, setArming)
                }}
                onFocus={(event) => {
                    onFocus?.(event)
                    if (canArm) armOnFocus(event, arming, setArming)
                }}
            />
            {arming.armed && (
                <LazyTooltipRoot
                    handle={arming.handle}
                    focusedTriggerId={arming.focusedTriggerId}
                    content={popupContent}
                    placement={placement}
                    offset={offset}
                    side={side}
                    align={align}
                    sideOffset={sideOffset}
                    multiline={multiline}
                    portalContainer={portalContainer}
                    disableHoverablePopup={disableHoverablePopup}
                    trackCursorAxis={trackCursorAxis}
                />
            )}
        </>
    )
}

function LazyTooltipRoot({
    handle,
    focusedTriggerId,
    content,
    placement,
    offset,
    side,
    align,
    sideOffset,
    multiline,
    portalContainer,
    disableHoverablePopup,
    trackCursorAxis,
}: Pick<
    LazyTooltipProps,
    | 'content'
    | 'placement'
    | 'offset'
    | 'side'
    | 'align'
    | 'sideOffset'
    | 'multiline'
    | 'portalContainer'
    | 'disableHoverablePopup'
    | 'trackCursorAxis'
> & {
    handle: TooltipHandle
    focusedTriggerId: string | null
}) {
    const overlay = useOverlay({
        kind: 'tooltip',
        closeOnClickOutside: false,
        placement,
        offset,
    })
    const position = overlay.positionProps
    return (
        <Tooltip
            handle={handle}
            disabled={content == null}
            defaultOpen={focusedTriggerId != null}
            defaultTriggerId={focusedTriggerId}
            disableHoverablePopup={disableHoverablePopup}
            trackCursorAxis={trackCursorAxis}
        >
            {content != null && (
                <TooltipPopup
                    side={side ?? position.side}
                    align={align ?? position.align}
                    sideOffset={sideOffset ?? position.sideOffset}
                    className={
                        multiline
                            ? 'max-h-80 max-w-md overflow-y-auto whitespace-pre-wrap'
                            : undefined
                    }
                    portalProps={
                        portalContainer != null
                            ? {
                                  ...overlay.portalProps,
                                  container: portalContainer,
                              }
                            : overlay.portalProps
                    }
                >
                    {content}
                </TooltipPopup>
            )}
        </Tooltip>
    )
}
