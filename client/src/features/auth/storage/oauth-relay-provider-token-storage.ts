const STORAGE_KEY_PREFIX = "memex-oauth-relay-provider-token:";

export function setStoredOAuthRelayProviderToken(
  sessionStorage: Storage,
  requestId: string,
  value: unknown,
): void {
  sessionStorage.setItem(
    `${STORAGE_KEY_PREFIX}${requestId}`,
    JSON.stringify(value),
  );
}

export function consumeStoredOAuthRelayProviderToken(
  sessionStorage: Storage,
  requestId: string,
): unknown {
  const key = `${STORAGE_KEY_PREFIX}${requestId}`;
  const rawValue = sessionStorage.getItem(key);
  if (rawValue == null) {
    return null;
  }
  sessionStorage.removeItem(key);
  try {
    return JSON.parse(rawValue);
  } catch {
    return null;
  }
}
