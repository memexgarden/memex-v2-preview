export function getUrlWithoutQueryValues(
  url: string | undefined,
): string | null {
  try {
    if (!url) return null;
    const parsed = new URL(url);
    const keys = Array.from(new Set(parsed.searchParams.keys()));
    return `${parsed.origin}${parsed.pathname}${keys.length > 0 ? `?${keys.map((key) => `${key}=`).join("&")}` : ""}`;
  } catch {
    return null;
  }
}
