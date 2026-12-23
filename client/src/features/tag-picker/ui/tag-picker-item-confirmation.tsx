import { useEffect } from "react";
import { Alert, AlertDescription } from "@/features/core/ui/coss/alert";
import { ConfirmationDialogView } from "@/features/core/ui/components/confirmation-dialog";
import type { TagPickerLogic } from "./tag-picker-logic";
import type { TagPickerLogicState } from "./tag-picker-logic-types";

export function TagPickerItemConfirmation({
  state,
  logic,
  documentSurface,
}: {
  state: Pick<
    TagPickerLogicState,
    "pendingDeleteItem" | "deletePendingItemState" | "deletePendingItemError"
  >;
  logic: Pick<
    TagPickerLogic,
    "cancelPendingDeleteItem" | "confirmPendingDeleteItem"
  >;
  documentSurface?: "owned" | "injected";
}) {
  const item = state.pendingDeleteItem;
  const isDeleting = state.deletePendingItemState === "running";

  // Effect: document "keydown" listener that confirms the pending delete on Enter while the dialog is open.
  useEffect(() => {
    if (!item || isDeleting) {
      return;
    }

    const handlePendingDeleteKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Enter" ||
        event.defaultPrevented ||
        event.repeat ||
        (event.target instanceof Element &&
          event.target.closest("button, a, input, select, textarea"))
      ) {
        return;
      }

      event.preventDefault();
      void logic.confirmPendingDeleteItem();
    };

    document.addEventListener("keydown", handlePendingDeleteKeyDown);
    return () =>
      document.removeEventListener("keydown", handlePendingDeleteKeyDown);
  }, [item, isDeleting, logic]);

  if (!item) {
    return null;
  }

  const itemLabel = item.type === "tag" ? "tag" : "folder";
  const isRemoval = item.folderId != null;
  const itemTitle = isRemoval
    ? "Remove from folder"
    : item.type === "tag"
      ? "Delete tag"
      : "Delete folder";
  return (
    <ConfirmationDialogView
      open
      title={itemTitle}
      description={`${isRemoval ? "Remove" : "Delete"} ${itemLabel} "${item.name}"${
        isRemoval
          ? " from this folder? The item will be kept in your library."
          : "? This action is irreversible."
      }`}
      confirmLabel={isRemoval ? "Remove" : "Delete"}
      pending={isDeleting}
      pendingLabel={isRemoval ? "Removing..." : "Deleting..."}
      onConfirm={() => {
        void logic.confirmPendingDeleteItem();
      }}
      onCancel={logic.cancelPendingDeleteItem}
      documentSurface={documentSurface}
    >
      {state.deletePendingItemError && (
        <Alert variant="error">
          <AlertDescription>{state.deletePendingItemError}</AlertDescription>
        </Alert>
      )}
    </ConfirmationDialogView>
  );
}
