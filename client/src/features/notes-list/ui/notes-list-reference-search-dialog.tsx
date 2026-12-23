import type { useUIContext } from "@/features/core/live/ui/context-provider";
import { useOverlay } from "@/features/core/ui/components/overlay";
import type { ExternalReferenceSearchRequest } from "@/features/editor/types";
import { Dialog, DialogPopup } from "@/features/core/ui/coss/dialog";
import type { Props } from "./notes-list-props";

type ReferenceSearchOverlaySurfaceComponent = ReturnType<
  typeof useUIContext
>["uiCapabilities"]["search"]["ReferenceSearchOverlaySurface"];
export const NotesListReferenceSearchDialog = (props: {
  dialogBinding: ReturnType<typeof useOverlay>;
  referenceSearchRequest: ExternalReferenceSearchRequest;
  ReferenceSearchOverlaySurface: ReferenceSearchOverlaySurfaceComponent;
  dashboardViewType: Props["dashboardViewType"];
  onClose: () => void;
}) => {
  const {
    dialogBinding: dialogBinding1,
    referenceSearchRequest,
    ReferenceSearchOverlaySurface,
    onClose,
  } = props;
  return (
    <Dialog {...dialogBinding1.rootProps} {...dialogBinding1.modalProps}>
      <DialogPopup
        portalProps={dialogBinding1.portalProps}
        {...dialogBinding1.popupProps}
        {...dialogBinding1.focusProps}
        aria-label={"Find a reference"}
        showCloseButton={false}
        className="w-fit max-w-none"
      >
        <div className="flex h-190 max-h-full w-280 max-w-full min-h-0 min-w-0 overflow-hidden max-md:h-full max-md:w-full">
          <ReferenceSearchOverlaySurface
            request={referenceSearchRequest}
            dashboardOrientation={
              window.innerWidth > window.innerHeight ? "landscape" : "portrait"
            }
            dashboardViewType={props.dashboardViewType ?? "desktop"}
            dashboardViewportWidth={window.innerWidth}
            onClose={onClose}
          />
        </div>
      </DialogPopup>
    </Dialog>
  );
};
