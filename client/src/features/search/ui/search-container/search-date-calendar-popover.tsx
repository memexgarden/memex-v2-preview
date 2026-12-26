import { useOverlay } from "@/features/core/ui/components/overlay";
import { Popover, PopoverPopup } from "@/features/core/ui/coss/popover";
import { Button } from "@/features/core/ui/coss/button";

import { Calendar } from "../search-filter-sidebar/calendar";

export interface SearchDateCalendarPopoverProps {
  anchorElement: HTMLElement;
  value?: Date;
  onSelect: (date?: Date) => void;
  onClear: () => void;
  onClose: () => void;
}

export const SearchDateCalendarPopover = (
  props: SearchDateCalendarPopoverProps,
) => {
  const calendarOverlay = useOverlay({
    kind: "popover",
    isOpen: true,
    onClose: props.onClose,
    targetRef: props.anchorElement,
    placement: "bottom-start",
    offset: 8,
    portalContainer: undefined,
  });
  return (
    <Popover {...calendarOverlay.rootProps} modal={false}>
      <PopoverPopup
        {...calendarOverlay.popupProps}
        {...calendarOverlay.focusProps}
        portalProps={calendarOverlay.portalProps}
        anchor={props.anchorElement}
        {...calendarOverlay.positionProps}
      >
        <div className="flex flex-col gap-2">
          <Calendar
            mode="single"
            selected={props.value}
            defaultMonth={props.value}
            onSelect={props.onSelect}
          />
          <div className="flex items-center gap-1 pt-1">
            <Button
              variant={"ghost"}
              size={"sm"}
              onClick={() => props.onSelect(new Date())}
            >
              {"Today"}
            </Button>
            <Button variant={"ghost"} size={"sm"} onClick={props.onClear}>
              {"Clear"}
            </Button>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
};
