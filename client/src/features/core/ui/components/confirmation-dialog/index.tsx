import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import {
  AlertDialog,
  AlertDialogPopup,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
} from "@/features/core/ui/coss/alert-dialog";
import { Button } from "@/features/core/ui/coss/button";
import {
  Dialog,
  DialogHeader,
  DialogPopup,
  DialogTitle,
  DialogDescription,
} from "@/features/core/ui/coss/dialog";
import { useOverlay, type OverlaySurface } from "../overlay";
import { ConfirmationDialogPlugin } from "./confirmation-dialog-plugin";

export { ConfirmationDialogPlugin } from "./confirmation-dialog-plugin";

interface ConfirmationDialogSurfaceProps {
  bottomStickOnMobile?: boolean;
  documentSurface?: OverlaySurface;
  portalRoot?: HTMLElement | ShadowRoot | null;
  shadowRoot?: ShadowRoot;
  zIndex?: number;
}

export interface ConfirmationDialogViewProps extends ConfirmationDialogSurfaceProps {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: ReactNode;
  cancelLabel?: ReactNode;
  /** The confirmed action runs: buttons are disabled and the dialog stays open. */
  pending?: boolean;
  pendingLabel?: ReactNode;
  confirmDisabled?: boolean;
  /** Extra content below the description, such as an error. */
  children?: ReactNode;
  /** The children hold a field: the text lines up with it on the left. */
  hasField?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * The one confirmation overlay of the app. Use `ConfirmationDialog` with
 * `ConfirmationDialogPlugin.request()` for a yes/no question; render this view
 * directly when the owner already keeps the open and pending state.
 */
export function ConfirmationDialogView({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  pending = false,
  pendingLabel,
  confirmDisabled = false,
  children,
  hasField = false,
  bottomStickOnMobile = false,
  onConfirm,
  onCancel,
  documentSurface,
  portalRoot,
  shadowRoot,
  zIndex,
}: ConfirmationDialogViewProps) {
  const titleId = useId();
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  // Focus the confirm action on open; while it is disabled (for example a
  // typed confirmation) keep Base UI's default, the first tabbable element.
  const initialFocus = () => {
    const confirmButton = confirmButtonRef.current;
    return confirmButton && !confirmButton.disabled ? confirmButton : true;
  };
  // The opening tap can send a compatibility mousedown to the new backdrop.
  const handleOpenChangeComplete = (isOpen: boolean) => {
    const button = confirmButtonRef.current;
    if (
      isOpen &&
      button &&
      button.ownerDocument.activeElement === button.ownerDocument.body
    ) {
      button.focus();
    }
  };
  const overlay = useOverlay({
    kind: "alert-dialog",
    isOpen: open,
    onClose: onCancel,
    shouldClose: () => !pending,
    documentSurface,
    portalContainer: portalRoot ?? undefined,
    shadowRoot,
    zIndex,
  });
  if (!open) return null;
  const rootProps = {
    ...overlay.rootProps,
    onOpenChangeComplete: bottomStickOnMobile
      ? handleOpenChangeComplete
      : undefined,
  };
  const Title = overlay.modal ? AlertDialogTitle : DialogTitle;
  const Description = overlay.modal
    ? AlertDialogDescription
    : DialogDescription;
  const Header = hasField ? DialogHeader : AlertDialogHeader;
  const content = (
    <>
      <Header>
        <Title id={titleId}>{title}</Title>
        {description != null && <Description>{description}</Description>}
        {hasField ? (
          <div className="flex flex-col gap-4 pt-2">{children}</div>
        ) : (
          children
        )}
      </Header>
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
          {pending && pendingLabel != null ? pendingLabel : confirmLabel}
        </Button>
      </AlertDialogFooter>
    </>
  );

  return overlay.modal ? (
    <AlertDialog {...rootProps}>
      <AlertDialogPopup
        {...overlay.popupProps}
        {...overlay.focusProps}
        initialFocus={initialFocus}
        portalProps={overlay.portalProps}
        bottomStickOnMobile={bottomStickOnMobile}
        aria-labelledby={titleId}
      >
        {content}
      </AlertDialogPopup>
    </AlertDialog>
  ) : (
    <Dialog {...rootProps} modal={false}>
      <DialogPopup
        {...overlay.popupProps}
        {...overlay.focusProps}
        initialFocus={initialFocus}
        portalProps={overlay.portalProps}
        role="alertdialog"
        aria-labelledby={titleId}
        showCloseButton={false}
        bottomStickOnMobile={bottomStickOnMobile}
      >
        {content}
      </DialogPopup>
    </Dialog>
  );
}

export interface ConfirmationDialogProps extends ConfirmationDialogSurfaceProps {
  logic: ConfirmationDialogPlugin;
}

export function ConfirmationDialog({
  logic,
  ...surfaceProps
}: ConfirmationDialogProps) {
  const state = useLogicState(logic);
  // Effect: registers this mounted dialog with the externally owned ConfirmationDialogPlugin, so request() can check that one dialog is mounted, and cancels a pending request on unmount.
  useLayoutEffect(() => logic.mountDialog(), [logic]);

  const request = state.request;
  const title = request?.title ?? "Confirm action";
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
      confirmLabel={request?.confirmLabel ?? "Confirm"}
      onConfirm={logic.confirm}
      onCancel={logic.cancel}
    />
  );
}
