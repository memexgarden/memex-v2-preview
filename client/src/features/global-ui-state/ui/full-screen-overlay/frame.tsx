import {
    Dialog,
    DialogPortal,
    DialogPrimitive,
} from '@/features/core/ui/coss/dialog'
import { OverlayDialog } from '@/features/core/ui/components/overlay-dialog'
import type { useOverlay } from '@/features/core/ui/components/overlay'
import type { FullScreenOverlayRegistry } from '.'
import type { FullScreenOverlayState } from './state'

export interface FullScreenOverlayFrameProps {
    overlay: NonNullable<FullScreenOverlayState>
    binding: ReturnType<typeof useOverlay>
    content: FullScreenOverlayRegistry[string] | undefined
    /** False where the host page keeps its focus and scroll (in-page UI). */
    modal: boolean
}

/**
 * The one frame around every full-screen overlay, in the dashboard, the
 * content viewer and the in-page UI: the coss dialog with its backdrop and
 * card. A click-through overlay (the video mini player) positions itself, so
 * it gets a bare layer that covers the viewport and lets clicks through.
 * Hosts bind with `closeOnClickOutside` set for a dismissible dialog.
 */
export function FullScreenOverlayFrame({
    overlay,
    binding,
    content: Content,
    modal,
}: FullScreenOverlayFrameProps) {
    const content = Content ? <Content {...overlay.props} /> : null

    if (overlay.isClickThrough) {
        return (
            <Dialog
                {...binding.rootProps}
                modal={false}
                disablePointerDismissal
            >
                <DialogPortal {...binding.portalProps}>
                    <div
                        data-memex-overlay="true"
                        className="pointer-events-none fixed inset-0 z-50"
                    >
                        <DialogPrimitive.Popup
                            {...binding.popupProps}
                            {...binding.focusProps}
                            initialFocus={false}
                            aria-label={'Memex dialog'}
                            data-memex-overlay="true"
                            className="pointer-events-auto outline-none"
                        >
                            {content}
                        </DialogPrimitive.Popup>
                    </div>
                </DialogPortal>
            </Dialog>
        )
    }

    return (
        <OverlayDialog
            binding={binding}
            modal={modal}
            aria-label="Memex dialog"
        >
            {content}
        </OverlayDialog>
    )
}
