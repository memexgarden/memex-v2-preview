export function normalizeWebsiteToolUrl(value: string): string | null {
  const trimmedValue = value.trim();
  if (!trimmedValue) {
    return null;
  }

  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmedValue);
  if (hasScheme && !/^https?:\/\//i.test(trimmedValue)) {
    return null;
  }

  const valueWithProtocol = hasScheme
    ? trimmedValue
    : `https://${trimmedValue}`;
  try {
    const parsedUrl = new URL(valueWithProtocol);
    const isSupportedProtocol =
      parsedUrl.protocol === "https:" || parsedUrl.protocol === "http:";
    return isSupportedProtocol && parsedUrl.hostname.length > 0
      ? parsedUrl.toString()
      : null;
  } catch {
    return null;
  }
}
