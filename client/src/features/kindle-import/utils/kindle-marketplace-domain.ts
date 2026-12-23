const DEFAULT_MARKETPLACE_DOMAIN = "amazon.com";

export function normalizeMarketplaceDomain(value?: string | null): string {
  const trimmed = (value ?? DEFAULT_MARKETPLACE_DOMAIN).trim().toLowerCase();
  try {
    return new URL(
      trimmed.includes("://") ? trimmed : `https://${trimmed}`,
    ).hostname.replace(/^www\./, "");
  } catch {
    return trimmed.replace(/^www\./, "") || DEFAULT_MARKETPLACE_DOMAIN;
  }
}
