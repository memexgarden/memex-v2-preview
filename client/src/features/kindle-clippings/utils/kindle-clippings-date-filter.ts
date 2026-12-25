import type {
  KindleClippingEntry,
  KindleClippingsParseResult,
} from "@app/common/features/kindle-clippings/types";
import { normalizeDateFromFreeText } from "@app/common/features/core/utils/normalize-date-from-free-text";
import type {
  KindleClippingsDateFilterFromPreset,
  KindleClippingsDateFilterToPreset,
} from "../storage/types";
import type {
  KindleClippingsDatePresetOption,
  KindleClippingsToolLandingLogicState,
} from "../ui/kindle-clippings-tool-landing-types";

export function getEndOfTodayTimestamp(now: Date): number {
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    59,
    999,
  ).getTime();
}

function getClippingTimestamp(clipping: KindleClippingEntry): number | null {
  return normalizeDateFromFreeText(clipping.addedOn ?? null);
}

export function filterKindleClippingsByDateRange(input: {
  parsed: KindleClippingsParseResult;
  fromTimestamp?: number;
  toTimestamp?: number;
  wholeBookKeys?: string[];
  now?: Date;
}): KindleClippingsParseResult {
  const highlights = input.parsed.highlights.filter((highlight) => {
    const clippingTimestamp = getClippingTimestamp(highlight);
    const fromTimestamp = input.wholeBookKeys?.includes(highlight.bookKey)
      ? undefined
      : input.fromTimestamp;

    if (clippingTimestamp == null) {
      return fromTimestamp == null;
    }

    if (fromTimestamp != null && clippingTimestamp < fromTimestamp) {
      return false;
    }

    if (input.toTimestamp != null && clippingTimestamp > input.toTimestamp) {
      return false;
    }

    return true;
  });
  const bookKeys = new Set(highlights.map((highlight) => highlight.bookKey));

  return {
    ...input.parsed,
    books: input.parsed.books.filter((book) =>
      bookKeys.has(book.clientBookKey),
    ),
    highlights,
  };
}

export function getDateFilterFromPresetOptions(
  lastSuccessfulParseAt: number | null,
): KindleClippingsDatePresetOption[] {
  return [
    { id: "beginning", label: "Since beginning" },
    ...(lastSuccessfulParseAt != null
      ? [
          {
            id: "last-success",
            label: `Since last time: ${new Date(
              lastSuccessfulParseAt,
            ).toLocaleString()}`,
          },
        ]
      : []),
    { id: "custom", label: "Custom" },
  ];
}

export function getDateFilterToPresetOptions(): KindleClippingsDatePresetOption[] {
  return [
    { id: "today", label: "Today" },
    { id: "custom", label: "Custom" },
  ];
}

/** The state change when the user picks a "from" preset of the date filter. */
export function getDateFilterFromPresetUpdate(input: {
  value: string;
  lastSuccessfulParseAt: number | null;
}): Partial<KindleClippingsToolLandingLogicState> {
  const preset: KindleClippingsDateFilterFromPreset =
    input.value === "last-success"
      ? "last-success"
      : input.value === "custom"
        ? "custom"
        : "beginning";

  return {
    dateFilterFromPreset: preset,
    isDateFilterFromPresetOpen: false,
    ...(preset === "beginning" ? { dateFilterFromTimestamp: undefined } : {}),
    ...(preset === "last-success"
      ? { dateFilterFromTimestamp: input.lastSuccessfulParseAt ?? undefined }
      : {}),
  };
}

/** The state change when the user picks a "to" preset of the date filter. */
export function getDateFilterToPresetUpdate(input: {
  value: string;
  now: Date;
}): Partial<KindleClippingsToolLandingLogicState> {
  const preset: KindleClippingsDateFilterToPreset =
    input.value === "custom" ? "custom" : "today";

  return {
    dateFilterToPreset: preset,
    isDateFilterToPresetOpen: false,
    ...(preset === "today"
      ? { dateFilterToTimestamp: getEndOfTodayTimestamp(input.now) }
      : {}),
  };
}
