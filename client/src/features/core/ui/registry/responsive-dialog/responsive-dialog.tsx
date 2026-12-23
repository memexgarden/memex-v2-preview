import {
  createContext,
  useContext,
  type ComponentProps,
  type CSSProperties,
} from "react";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { useLogic } from "../../../logic/use-logic.js";
import {
  DialogClose,
  DialogDescription,
  DialogFooter as CossDialogFooter,
  DialogHeader as CossDialogHeader,
  DialogPanel as CossDialogPanel,
  DialogPopup as CossDialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../../coss/dialog.js";
import {
  Drawer,
  DrawerFooter,
  DrawerHeader,
  DrawerPanel,
  DrawerPopup,
} from "../../coss/drawer.js";
import { cn } from "../../coss/lib/utils.js";
import { useIsMobile } from "../../coss/use-media-query.js";
import {
  ResponsiveDialogLogic,
  type DialogLayout,
} from "./responsive-dialog-logic.js";

const DialogContext = createContext<ResponsiveDialogLogic | null>(null);

type DialogProps = Omit<
  ComponentProps<typeof Drawer>,
  | "position"
  | "swipeDirection"
  | "snapPoints"
  | "snapPoint"
  | "defaultSnapPoint"
  | "onSnapPointChange"
  | "snapToSequentialPoints"
>;

/**
 * The coss dialog on a wide screen, and the coss drawer as a bottom sheet on a
 * phone, as the coss particle p-drawer-12 does.
 *
 * Both layouts use the drawer root. Base UI builds it on the dialog root, so
 * the dialog parts work in it, and the open state, the triggers, and the page
 * around them stay mounted when the layout changes.
 */
function Dialog(props: DialogProps) {
  const parent = useContext(DialogContext);
  return parent ? (
    <NestedDialog {...props} parent={parent} />
  ) : (
    <ScreenDialog {...props} />
  );
}

/** Has the layout of the dialog around it, so that the two stack. */
function NestedDialog({
  parent,
  ...props
}: DialogProps & { parent: ResponsiveDialogLogic }) {
  return <DialogRoot {...props} layout={useLogicState(parent).layout} />;
}

function ScreenDialog(props: DialogProps) {
  return <DialogRoot {...props} layout={useIsMobile() ? "sheet" : "dialog"} />;
}

function DialogRoot({
  layout,
  onOpenChange,
  onOpenChangeComplete,
  ...props
}: DialogProps & { layout: DialogLayout }) {
  const { logic } = useLogic({
    LogicClass: ResponsiveDialogLogic,
    deps: {},
    inputs: {
      open: props.open,
      defaultOpen: props.defaultOpen ?? false,
      layout,
    },
  });

  return (
    <DialogContext.Provider value={logic}>
      <Drawer
        {...props}
        onOpenChange={(open, details) => {
          onOpenChange?.(open, details);
          if (!details.isCanceled) {
            logic.handleOpenChange(open);
          }
        }}
        onOpenChangeComplete={(open) => {
          onOpenChangeComplete?.(open);
          logic.handleOpenChangeComplete(open);
        }}
      />
    </DialogContext.Provider>
  );
}

function useIsSheet(): boolean {
  const logic = useContext(DialogContext);
  if (!logic) {
    throw new Error("Put the parts of a dialog in a Dialog.");
  }
  return useLogicState(logic).layout === "sheet";
}

// The two popups give a different state to a function in these props.
type DialogPopupProps = Omit<
  ComponentProps<typeof CossDialogPopup>,
  "bottomStickOnMobile" | "render" | "className" | "style"
> & { className?: string; style?: CSSProperties };

function DialogPopup({
  className,
  children,
  showCloseButton,
  closeProps,
  ...props
}: DialogPopupProps) {
  if (!useIsSheet()) {
    return (
      <CossDialogPopup
        // The dialog keeps its layout in a window that became narrow.
        bottomStickOnMobile={false}
        className={className}
        closeProps={closeProps}
        showCloseButton={showCloseButton}
        {...props}
      >
        {children}
      </CossDialogPopup>
    );
  }
  return (
    // The maximum width and the close button of a caller are for the dialog. A
    // sheet has full width, and a swipe or a tap beside it closes it.
    <DrawerPopup className={cn(className, "max-w-none!")} showBar {...props}>
      {children}
    </DrawerPopup>
  );
}

function DialogHeader(props: ComponentProps<typeof CossDialogHeader>) {
  return useIsSheet() ? (
    <DrawerHeader {...props} />
  ) : (
    <CossDialogHeader {...props} />
  );
}

function DialogPanel(props: ComponentProps<typeof CossDialogPanel>) {
  return useIsSheet() ? (
    <DrawerPanel {...props} />
  ) : (
    <CossDialogPanel {...props} />
  );
}

function DialogFooter(props: ComponentProps<typeof CossDialogFooter>) {
  return useIsSheet() ? (
    <DrawerFooter {...props} />
  ) : (
    <CossDialogFooter {...props} />
  );
}

// The trigger, close, title, and description are the same in both coss parts.
export {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
};
