import type { ReactNode } from 'react'

import type { useOverlay } from '@/features/core/ui/components/overlay'
import { Dialog, DialogPopup } from '@/features/core/ui/coss/dialog'
import { cn } from '@/features/core/ui/coss/lib/utils'

export interface OverlayDialogProps {
    /** The `useOverlay({ kind: 'dialog', ... })` binding of the owner. */
    binding: ReturnType<typeof useOverlay>
    'aria-label': string
    /** Defaults to the binding's own modality. */
    modal?: boolean
    initialFocus?: boolean
    /** Layout classes for the card only (width, height). */
    className?: string
    children: ReactNode
}

const stopHostPageEvent = (event: {
    stopPropagation(): void
    nativeEvent: Event
}): void => {
    event.stopPropagation()
    event.nativeEvent.stopImmediatePropagation()
}

/** On the portal element: presses in the dialog stop before the host page. */
const hostPageIsolation = {
    onClick: stopHostPageEvent,
    onPointerDown: stopHostPageEvent,
    onPointerUp: stopHostPageEvent,
    onMouseDown: stopHostPageEvent,
    onMouseUp: stopHostPageEvent,
    onTouchStart: stopHostPageEvent,
    onTouchEnd: stopHostPageEvent,
}

/**
 * The one dialog shell for every centred Memex dialog: the stock coss
 * `DialogPopup` (backdrop, card, border, radius, shadow) bound to a
 * `useOverlay` binding. Outside clicks close it through the binding's
 * `closeOnClickOutside`, not through Base UI.
 *
 * In an injected surface (a web page) presses inside the dialog and its
 * backdrop stop at Memex's React root, so the host page never sees them.
 */
export function OverlayDialog({
    binding,
    'aria-label': ariaLabel,
    modal,
    initialFocus,
    className,
    children,
}: OverlayDialogProps) {
    return (
        <Dialog
            {...binding.rootProps}
            modal={modal ?? binding.modal}
            disablePointerDismissal
        >
            <DialogPopup
                portalProps={
                    binding.state.surface === 'injected'
                        ? { ...binding.portalProps, ...hostPageIsolation }
                        : binding.portalProps
                }
                {...binding.popupProps}
                {...binding.focusProps}
                initialFocus={initialFocus}
                aria-label={ariaLabel}
                data-memex-overlay="true"
                showCloseButton={false}
                bottomStickOnMobile={false}
                className={cn('w-auto max-w-full overflow-y-auto', className)}
            >
                {children}
            </DialogPopup>
        </Dialog>
    )
}
