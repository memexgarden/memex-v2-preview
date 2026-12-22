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

export function roundScore(
  score: number | null | undefined,
): number | undefined {
  return score == null ? undefined : Math.round(score * 1_000) / 1_000;
}

export function getDomain(url: string | undefined): string | null {
  try {
    return url ? new URL(url).hostname : null;
  } catch {
    return null;
  }
}
