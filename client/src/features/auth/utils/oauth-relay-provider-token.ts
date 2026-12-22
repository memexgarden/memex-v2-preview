import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  consumeStoredOAuthRelayProviderToken,
  setStoredOAuthRelayProviderToken,
} from "../storage/oauth-relay-provider-token-storage";
const OAUTH_RELAY_PROVIDER_TOKEN_TTL_MS = 2 * 60 * 1000;
interface StoredOAuthRelayProviderToken {
  providerToken: string;
  providerRefreshToken: string | null;
  expiresAt: number;
}
/** Null when the browser blocks the storage. */
function getSessionStorage(windowObject: Window): Storage | null {
  try {
    return windowObject.sessionStorage;
  } catch {
    return null;
  }
}
function resolveSessionStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined) {
    return storage;
  }
  return typeof window === "undefined" ? null : getSessionStorage(window);
}
function normalizeToken(token: string | null | undefined): string | null {
  const normalized = token?.trim();
  return normalized ? normalized : null;
}
export function storeOAuthRelayProviderToken(params: {
  requestId: string | null | undefined;
  providerToken: string | null | undefined;
  providerRefreshToken?: string | null;
  storage?: Storage | null;
}): void {
  const requestId = normalizeToken(params.requestId);
  const providerToken = normalizeToken(params.providerToken);
  const storage = resolveSessionStorage(params.storage);
  if (!requestId || !providerToken || !storage) {
    return;
  }
  const value: StoredOAuthRelayProviderToken = {
    providerToken,
    providerRefreshToken: normalizeToken(params.providerRefreshToken),
    expiresAt: Date.now() + OAUTH_RELAY_PROVIDER_TOKEN_TTL_MS,
  };
  setStoredOAuthRelayProviderToken(storage, requestId, value);
}
export function storeOAuthRelayProviderTokenFromUrl(params: {
  search: string;
  hash: string;
  storage?: Storage | null;
}): void {
  const searchParams = new URLSearchParams(params.search);
  const hashParams = new URLSearchParams(params.hash.replace(/^#/, ""));
  storeOAuthRelayProviderToken({
    requestId: searchParams.get("requestId"),
    providerToken: hashParams.get("provider_token"),
    providerRefreshToken: hashParams.get("provider_refresh_token"),
    storage: params.storage,
  });
}
export function consumeOAuthRelayProviderToken(params: {
  requestId: string;
  storage?: Storage | null;
}): Pick<AuthSessionPayload, "providerToken" | "providerRefreshToken"> | null {
  const storage = resolveSessionStorage(params.storage);
  if (!storage) {
    return null;
  }
  const value = consumeStoredOAuthRelayProviderToken(
    storage,
    params.requestId,
  ) as Partial<StoredOAuthRelayProviderToken> | null;
  if (value == null) {
    return null;
  }
  const providerToken = normalizeToken(value.providerToken);
  if (!providerToken || (value.expiresAt ?? 0) < Date.now()) {
    return null;
  }
  return {
    providerToken,
    providerRefreshToken: normalizeToken(value.providerRefreshToken),
  };
}
export function consumeOAuthRelayProviderTokenFromWindow(params: {
  requestId: string;
  windowObject: Window;
}): Pick<AuthSessionPayload, "providerToken" | "providerRefreshToken"> | null {
  const storage = getSessionStorage(params.windowObject);
  if (!storage) {
    return null;
  }
  const value = consumeStoredOAuthRelayProviderToken(
    storage,
    params.requestId,
  ) as Partial<StoredOAuthRelayProviderToken> | null;
  if (value == null) {
    return null;
  }
  const providerToken = normalizeToken(value.providerToken);
  if (!providerToken || (value.expiresAt ?? 0) < Date.now()) {
    return null;
  }
  return {
    providerToken,
    providerRefreshToken: normalizeToken(value.providerRefreshToken),
  };
}
export function applyOAuthRelayProviderToken(
  session: AuthSessionPayload,
  requestId: string,
): AuthSessionPayload {
  const providerTokens = consumeOAuthRelayProviderToken({
    requestId,
  });
  if (!providerTokens?.providerToken) {
    return session;
  }
  return {
    ...session,
    providerToken: providerTokens.providerToken,
    providerRefreshToken: providerTokens.providerRefreshToken,
  };
}
