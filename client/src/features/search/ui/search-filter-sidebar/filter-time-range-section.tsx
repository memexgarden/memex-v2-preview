import type { ReactNode } from "react";
import type { useResponsiveOverlay } from "@/features/core/ui/components/responsive-menu/surface";
import {
  Menu,
  MenuPopup,
  MenuItem,
} from "@/features/core/ui/components/responsive-menu";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectPopup,
  SelectItem,
} from "@/features/core/ui/components/responsive-select";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Button } from "@/features/core/ui/coss/button";
import { Alert } from "@/features/core/ui/coss/alert";
import { Input } from "@/features/core/ui/coss/input";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import type { IconSource } from "@/features/icons/types";
import { ClockIcon } from "@/features/icons/ui";
import { SearchDateField } from "../search-container/search-date-field";
import { parseCustomSearchFilterRelativeTimeRange } from "../search-container/filter-sidebar-model";
import {
  formatRelativeTimeRangeLabel,
  RELATIVE_TIME_RANGE_OPTIONS,
} from "./relative-time-range-labels";
import type { SearchFilterSidebarContentProps } from "./search-filter-sidebar-types";
import type { SearchFilterSidebarLogic } from "./search-filter-sidebar-logic";
import type { SearchFilterSidebarLogicState } from "./search-filter-sidebar-logic-state";

type DropdownItem = {
  id?: string;
  label: ReactNode;
  action: () => void;
  icon?: IconSource;
  endAdornment?: ReactNode;
  disabled?: boolean;
  selected?: boolean;
  testId?: string;
};

function formatViewDate(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(timestamp));
}

/** The body of the Time Range section: the relative range menu, the custom range fields and the start and end date fields. */
export const TimeRangeFilterSectionBody = ({
  values,
  locks,
  actions,
  logic,
  state,
  isTimeRangeLocked,
  relativeRangeOverlay,
  unitSelectOverlay,
  openUnitSelectOverlay,
}: {
  values: SearchFilterSidebarContentProps["values"];
  locks: SearchFilterSidebarContentProps["locks"];
  actions: SearchFilterSidebarContentProps["actions"];
  logic: SearchFilterSidebarLogic;
  state: SearchFilterSidebarLogicState;
  isTimeRangeLocked: boolean;
  relativeRangeOverlay: ReturnType<typeof useResponsiveOverlay>;
  unitSelectOverlay: ReturnType<typeof useResponsiveOverlay>;
  openUnitSelectOverlay: () => void;
}) => {
  const {
    customRelativeTimeAmount,
    customRelativeTimeUnit,
    isCustomRelativeTimeRangeOpen,
    isRelativeTimeRangeOpen,
    relativeTimeRangeButtonElement,
    relativeTimeRangeMenuWidth,
  } = state;
  const { setRelativeTimeRangeButtonElement } = logic;
  return (
    <div className={cn("flex flex-col gap-2", undefined)}>
      <Button
        onClick={logic.toggleRelativeTimeRangeOpen}
        variant={"outline"}
        size={"sm"}
        disabled={isTimeRangeLocked}
        ref={setRelativeTimeRangeButtonElement}
        aria-expanded={isRelativeTimeRangeOpen}
      >
        <ClockIcon className="shrink-0" />
        {formatRelativeTimeRangeLabel(values.relativeTimeRange)}
      </Button>
      {isRelativeTimeRangeOpen && relativeTimeRangeButtonElement != null && (
        <Menu {...relativeRangeOverlay.rootProps} modal={false}>
          <MenuPopup
            anchor={relativeTimeRangeButtonElement}
            {...relativeRangeOverlay.positionProps}
            portalProps={relativeRangeOverlay.portalProps}
            aria-label="Relative time range"
            {...relativeRangeOverlay.popupProps}
            {...relativeRangeOverlay.focusProps}
            {...relativeRangeOverlay.menuPopupProps}
            style={{
              width: relativeTimeRangeMenuWidth,
            }}
          >
            {[
              ...RELATIVE_TIME_RANGE_OPTIONS.map((option) => ({
                id: option.id,
                label: option.label,
                selected: option.id === values.relativeTimeRange,
                action: () => logic.selectRelativeTimeRange(option.id),
              })),
              {
                id: "custom-relative-range",
                label: "Last…",
                selected:
                  parseCustomSearchFilterRelativeTimeRange(
                    values.relativeTimeRange,
                  ) != null,
                action: logic.openCustomRelativeTimeRange,
              },
            ].map((item: DropdownItem, index) => (
              <MenuItem
                key={item.id ?? index}
                closeOnClick={false}
                disabled={item.disabled}
                data-testid={item.testId}
                onClick={item.action}
              >
                {item.icon && <SourceIcon icon={item.icon} />}
                {item.label}
                {item.endAdornment}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      )}
      {isCustomRelativeTimeRangeOpen ? (
        <div className={cn("flex items-center gap-1", undefined)}>
          <span className={cn("text-xs text-muted-foreground", undefined)}>
            Last
          </span>
          <Input
            value={customRelativeTimeAmount}
            className={cn("min-w-0", undefined)}
            onChange={(event) => {
              event.stopPropagation();
              logic.setCustomRelativeTimeAmount(event.target.value);
            }}
            aria-label={"Relative range amount"}
            size={"sm"}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (
                !event.nativeEvent.isComposing &&
                !event.defaultPrevented &&
                event.key === "Enter"
              ) {
                logic.applyCustomRelativeTimeRange();
              }
            }}
          />
          <Select
            {...unitSelectOverlay.rootProps}
            {...unitSelectOverlay.modalProps}
            onOpenChange={(open, details) => {
              unitSelectOverlay.rootProps.onOpenChange(open, details);
              if (open) openUnitSelectOverlay();
            }}
            value={customRelativeTimeUnit}
            onValueChange={(value) => {
              if (value != null) logic.setCustomRelativeTimeUnit(value);
            }}
            disabled={false}
          >
            <SelectTrigger
              aria-label={"Relative range unit"}
              size="sm"
              className={cn("min-w-0", undefined)}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectPopup
              {...unitSelectOverlay.positionProps}
              portalProps={unitSelectOverlay.portalProps}
              {...unitSelectOverlay.popupProps}
              {...unitSelectOverlay.focusProps}
              alignItemWithTrigger={false}
              aria-label="Relative range unit"
            >
              {[
                {
                  label: "days",
                  value: "days",
                },
                {
                  label: "weeks",
                  value: "weeks",
                },
                {
                  label: "months",
                  value: "months",
                },
              ].map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <Button
            onClick={logic.applyCustomRelativeTimeRange}
            variant={"outline"}
            size={"sm"}
            disabled={Number(customRelativeTimeAmount) < 1}
          >
            {"Apply"}
          </Button>
        </div>
      ) : null}
      {values.relativeTimeRange !== "all-time" ? (
        <div className={cn("text-xs text-muted-foreground", undefined)}>
          {values.startDate != null
            ? formatViewDate(values.startDate)
            : "Beginning"}{" "}
          – {values.endDate != null ? formatViewDate(values.endDate) : "Now"}
        </div>
      ) : null}
      <SearchDateField
        label={
          values.viewTimeRange?.start != null
            ? `From (view starts ${formatViewDate(values.viewTimeRange.start)})`
            : "From"
        }
        value={values.startDate}
        boundary="start"
        disabled={locks.isSharedStartDateLocked}
        onChange={actions.setStartDate}
        forceDateOnly={values.relativeTimeRange !== "all-time"}
      />
      <SearchDateField
        label={
          values.viewTimeRange?.end != null
            ? `Until (view ends ${formatViewDate(values.viewTimeRange.end)})`
            : "Until"
        }
        value={values.endDate}
        boundary="end"
        disabled={locks.isSharedEndDateLocked}
        onChange={actions.setEndDate}
        forceDateOnly={values.relativeTimeRange !== "all-time"}
      />
      {values.viewTimeRangeErrorMessage ? (
        <Alert role="alert" className={cn("", undefined)} variant={"error"}>
          {values.viewTimeRangeErrorMessage}
        </Alert>
      ) : null}
    </div>
  );
};
