import type { MemexV1Projection } from "./contracts";

export function earliestContentItems(
  items: MemexV1Projection["content"],
): MemexV1Projection["content"] {
  const byContentId = new Map<string, (typeof items)[number]>();
  for (const item of items) {
    const existing = byContentId.get(item.contentId);
    if (
      !existing ||
      Date.parse(item.sourceCreatedAt) < Date.parse(existing.sourceCreatedAt)
    ) {
      byContentId.set(item.contentId, item);
    }
  }
  return [...byContentId.values()].sort(
    (left, right) =>
      Date.parse(left.sourceCreatedAt) - Date.parse(right.sourceCreatedAt) ||
      left.contentId.localeCompare(right.contentId),
  );
}

export function chunks<T>(items: T[], size = 250): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}
