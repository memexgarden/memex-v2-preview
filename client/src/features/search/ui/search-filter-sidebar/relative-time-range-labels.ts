import {
  parseCustomSearchFilterRelativeTimeRange,
  type SearchFilterRelativeTimeRange,
} from "../search-container/filter-sidebar-model";

export const RELATIVE_TIME_RANGE_OPTIONS: Array<{
  id: SearchFilterRelativeTimeRange;
  label: string;
}> = [
  {
    id: "all-time",
    label: "All time",
  },
  {
    id: "today",
    label: "Today",
  },
  {
    id: "last-week",
    label: "Last 7 days",
  },
  {
    id: "last-30d",
    label: "Last 30 days",
  },
  {
    id: "last-48h",
    label: "Last 48 hours",
  },
  {
    id: "last-month",
    label: "Last month",
  },
  {
    id: "last-year",
    label: "Last year",
  },
];
export function formatRelativeTimeRangeLabel(
  range: SearchFilterRelativeTimeRange,
): string {
  const fixedOption = RELATIVE_TIME_RANGE_OPTIONS.find(
    (option) => option.id === range,
  );
  if (fixedOption != null) {
    return fixedOption.label;
  }
  const customRange = parseCustomSearchFilterRelativeTimeRange(range);
  if (customRange == null) {
    return "All time";
  }
  return `Last ${customRange.amount} ${customRange.unit}`;
}
