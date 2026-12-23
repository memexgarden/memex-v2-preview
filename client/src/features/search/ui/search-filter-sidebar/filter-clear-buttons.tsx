import { Button } from "@/features/core/ui/coss/button";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { XIcon } from "@/features/icons/ui";

export const renderClearButton = (
  label: string,
  onClear: () => void | Promise<void>,
) => (
  <LazyTooltip render={<span className="inline-flex" />} content={label}>
    <Button
      onClick={(event) => {
        event.stopPropagation();
        void onClear();
      }}
      variant={"ghost"}
      size={"icon-xs"}
      aria-label={label}
    >
      <XIcon className="shrink-0" />
    </Button>
  </LazyTooltip>
);
/** A copy of the clear button for the row's trailing slot, which shows it while the row is not hovered or focused; hover and focus swap in the hover actions' own clear button at the same place, so the copy stays out of the tab order and the accessibility tree. */
export const renderClearButtonCopy = (onClear: () => void | Promise<void>) => (
  <Button
    onClick={(event) => {
      event.stopPropagation();
      void onClear();
    }}
    variant={"ghost"}
    size={"icon-xs"}
    aria-hidden
    tabIndex={-1}
  >
    <XIcon className="shrink-0" />
  </Button>
);
