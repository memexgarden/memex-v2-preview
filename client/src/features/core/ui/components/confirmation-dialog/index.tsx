import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import {
    AlertDialog,
    AlertDialogPopup,
    AlertDialogHeader,
    AlertDialogFooter,
    AlertDialogTitle,
    AlertDialogDescription,
} from '@/features/core/ui/coss/alert-dialog'
import { Button } from '@/features/core/ui/coss/button'
import {
    Dialog,
    DialogPopup,
    DialogTitle,
    DialogDescription,
} from '@/features/core/ui/coss/dialog'
import { useOverlay, type OverlaySurface } from '../overlay'
import { ConfirmationDialogLogic } from './logic'

export { ConfirmationDialogLogic, type ConfirmationRequest } from './logic'

interface ConfirmationDialogSurfaceProps {
    documentSurface?: OverlaySurface
    portalRoot?: HTMLElement | ShadowRoot | null
    shadowRoot?: ShadowRoot
    zIndex?: number
}

export interface ConfirmationDialogViewProps extends ConfirmationDialogSurfaceProps {
    open: boolean
    title: ReactNode
    description?: ReactNode
    confirmLabel?: ReactNode
    cancelLabel?: ReactNode
    /** The confirmed action runs: buttons are disabled and the dialog stays open. */
    pending?: boolean
    pendingLabel?: ReactNode
    confirmDisabled?: boolean
    /** Extra content below the description, such as a typed confirmation field. */
    children?: ReactNode
    onConfirm: () => void
    onCancel: () => void
}

/**
 * The one confirmation overlay of the app. Use `ConfirmationDialog` with
 * `ConfirmationDialogLogic.request()` for a yes/no question; render this view
 * directly when the owner already keeps the open and pending state.
 */
export function ConfirmationDialogView({
    open,
    title,
    description,
    confirmLabel = 'Confirm',
    cancelLabel = 'Cancel',
    pending = false,
    pendingLabel,
    confirmDisabled = false,
    children,
    onConfirm,
    onCancel,
    documentSurface,
    portalRoot,
    shadowRoot,
    zIndex,
}: ConfirmationDialogViewProps) {
    const titleId = useId()
    const confirmButtonRef = useRef<HTMLButtonElement>(null)
    // Focus the confirm action on open; while it is disabled (for example a
    // typed confirmation) keep Base UI's default, the first tabbable element.
    const initialFocus = () => {
        const confirmButton = confirmButtonRef.current
        return confirmButton && !confirmButton.disabled ? confirmButton : true
    }
    const overlay = useOverlay({
        kind: 'alert-dialog',
        isOpen: open,
        onClose: onCancel,
        shouldClose: () => !pending,
        documentSurface,
        portalContainer: portalRoot ?? undefined,
        shadowRoot,
        zIndex,
    })
    if (!open) return null
    const Title = overlay.modal ? AlertDialogTitle : DialogTitle
    const Description = overlay.modal
        ? AlertDialogDescription
        : DialogDescription
    const content = (
        <>
            <AlertDialogHeader>
                <Title id={titleId}>{title}</Title>
                {description != null && (
                    <Description>{description}</Description>
                )}
                {children}
            </AlertDialogHeader>
            <AlertDialogFooter>
                <Button variant="outline" onClick={onCancel} disabled={pending}>
                    {cancelLabel}
                </Button>
                <Button
                    ref={confirmButtonRef}
                    variant="destructive"
                    onClick={onConfirm}
                    disabled={pending || confirmDisabled}
                >
                    {pending && pendingLabel != null
                        ? pendingLabel
                        : confirmLabel}
                </Button>
            </AlertDialogFooter>
        </>
    )

    return overlay.modal ? (
        <AlertDialog {...overlay.rootProps}>
            <AlertDialogPopup
                {...overlay.popupProps}
                {...overlay.focusProps}
                initialFocus={initialFocus}
                portalProps={overlay.portalProps}
                bottomStickOnMobile={false}
                aria-labelledby={titleId}
            >
                {content}
            </AlertDialogPopup>
        </AlertDialog>
    ) : (
        <Dialog {...overlay.rootProps} modal={false}>
            <DialogPopup
                {...overlay.popupProps}
                {...overlay.focusProps}
                initialFocus={initialFocus}
                portalProps={overlay.portalProps}
                role="alertdialog"
                aria-labelledby={titleId}
                showCloseButton={false}
                bottomStickOnMobile={false}
            >
                {content}
            </DialogPopup>
        </Dialog>
    )
}

export interface ConfirmationDialogProps extends ConfirmationDialogSurfaceProps {
    logic: ConfirmationDialogLogic
}

export function ConfirmationDialog({
    logic,
    ...surfaceProps
}: ConfirmationDialogProps) {
    const state = useLogicState(logic)
    // Effect: registers this mounted dialog with the externally owned ConfirmationDialogLogic, so request() can check that one dialog is mounted, and cancels a pending request on unmount.
    useLayoutEffect(() => logic.mountDialog(), [logic])

    const request = state.request
    const title = request?.title ?? 'Confirm action'
    return (
        <ConfirmationDialogView
            {...surfaceProps}
            open={request != null}
            title={
                request?.truncateTitle ? (
                    <span className="block truncate">{title}</span>
                ) : (
                    title
                )
            }
            description={request?.description}
            confirmLabel={request?.confirmLabel ?? 'Confirm'}
            onConfirm={logic.confirm}
            onCancel={logic.cancel}
        />
    )
}
