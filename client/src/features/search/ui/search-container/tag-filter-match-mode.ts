export type TagFilterMatchMode = "all" | "any" | "notAll" | "notAny";

export const DEFAULT_TAG_FILTER_MATCH_MODE: TagFilterMatchMode = "any";

const TAG_FILTER_MATCH_MODE_ORDER: TagFilterMatchMode[] = [
  "all",
  "any",
  "notAll",
  "notAny",
];

export const TAG_FILTER_MATCH_MODE_LABELS: Record<TagFilterMatchMode, string> =
  {
    all: "All",
    any: "Any",
    notAll: "Not all",
    notAny: "Not Any",
  };

export function getNextTagFilterMatchMode(
  mode: TagFilterMatchMode,
): TagFilterMatchMode {
  const currentIndex = TAG_FILTER_MATCH_MODE_ORDER.indexOf(mode);
  return TAG_FILTER_MATCH_MODE_ORDER[
    (currentIndex + 1) % TAG_FILTER_MATCH_MODE_ORDER.length
  ];
}
