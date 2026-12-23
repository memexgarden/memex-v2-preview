export function parseUrl(url) {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

export function normalizeFeedUrl(publicationUrl) {
  return new URL("/feed", publicationUrl).toString();
}

export function normalizeSitemapUrl(publicationUrl) {
  return new URL("/sitemap.xml", publicationUrl).toString();
}

export function normalizeArtifactUrl(value, fallbackUrl) {
  const parsed = parseUrl(value || fallbackUrl);
  if (!parsed) return fallbackUrl;
  parsed.hash = "";
  return parsed.toString();
}
