export function getSaveContentUrls(payload: unknown): string[] {
  const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const items = Array.isArray(record(payload).items)
    ? (record(payload).items as unknown[])
    : [payload];
  return items.flatMap((item) => {
    const url = record(record(item).data).url;
    return typeof url === "string" && url.trim() ? [url.trim()] : [];
  });
}
