import { cn } from "@/features/core/ui/coss/lib/utils";
import { Button } from "@/features/core/ui/coss/button";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import type { SearchFilterSidebarContentProps } from "./search-filter-sidebar-types";

/** The Tags row's hover actions: the button that cycles the tag filter match mode. */
export const TagFilterModeAction = ({
  values,
  locks,
  actions,
  tagFilterModeLabel,
  nextTagFilterModeLabel,
}: {
  values: SearchFilterSidebarContentProps["values"];
  locks: SearchFilterSidebarContentProps["locks"];
  actions: SearchFilterSidebarContentProps["actions"];
  tagFilterModeLabel: string;
  nextTagFilterModeLabel: string;
}) => (
  <>
    <div
      className={cn(
        "flex min-w-0 max-w-full flex-wrap items-center justify-end",
        "gap-1",

        undefined,
      )}
    >
      {/* The mode only matters once a tag is selected. */}
      {values.selectedTagIds.length > 0 ? (
        <LazyTooltip
          render={<span className="inline-flex" />}
          content={`Tag filter mode: ${tagFilterModeLabel}`}
        >
          <Button
            disabled={locks.isSharedTagsLocked}
            onClick={(event) => {
              event.stopPropagation();
              void actions.cycleTagFilterMode();
            }}
            variant="outline"
            size="xs"
            aria-label={`Tag filter mode: ${tagFilterModeLabel}. Click to switch to ${nextTagFilterModeLabel}.`}
          >
            {tagFilterModeLabel}
          </Button>
        </LazyTooltip>
      ) : null}
    </div>
  </>
);
