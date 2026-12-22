import type { Deps } from "../logic/types";
import type { AuthStorage } from "../storage/auth-storage";

// As long as the auth server keeps the sign-in's state.
const X_SYNC_CONNECT_REQUEST_TTL_MS = 10 * 60 * 1000;
const X_SYNC_CONNECT_PROVIDER_TOKEN_TTL_MS = 2 * 60 * 1000;

type StoreTokenStorage = Pick<
  AuthStorage,
  | "getPendingXSyncConnect"
  | "clearPendingXSyncConnect"
  | "storeXSyncConnectProviderToken"
>;

export async function storeXSyncConnectProviderToken(
  authStorage: StoreTokenStorage,
  params: {
    search: string;
    providerToken: string | null | undefined;
    providerRefreshToken?: string | null;
  },
): Promise<void> {
  const providerToken = params.providerToken?.trim();
  const searchParams = new URLSearchParams(params.search);
  if (!providerToken || searchParams.get("xSyncConnect") !== "1") {
    return;
  }
  // Any site can link here with the provider token of an X account it
  // controls. Only the top-level return of a connect this tab started counts.
  if (
    typeof window === "undefined" ||
    window.top !== window.self ||
    !takeXSyncConnectRequest(authStorage, searchParams.get("xSyncConnectId"))
  ) {
    return;
  }
  authStorage.storeXSyncConnectProviderToken({
    providerToken,
    providerRefreshToken: params.providerRefreshToken?.trim() || null,
    expiresAt: Date.now() + X_SYNC_CONNECT_PROVIDER_TOKEN_TTL_MS,
  });
}

export async function storeXSyncConnectProviderTokenFromUrl(
  authStorage: StoreTokenStorage,
  params: {
    search: string;
    hash: string;
  },
): Promise<void> {
  const hashParams = new URLSearchParams(params.hash.replace(/^#/, ""));
  await storeXSyncConnectProviderToken(authStorage, {
    search: params.search,
    providerToken: hashParams.get("provider_token"),
    providerRefreshToken: hashParams.get("provider_refresh_token"),
  });
}

/** Starts an X sync connect in this tab; its return URL carries the id. */
export async function startXSyncConnect({
  authStorage,
  crypto,
}: {
  authStorage: Pick<
    AuthStorage,
    "isSessionStorageAvailable" | "storePendingXSyncConnect"
  >;
  crypto: Pick<Deps["services"]["crypto"], "randomBytes">;
}): Promise<string> {
  if (!authStorage.isSessionStorageAvailable) {
    throw new Error("X sync needs session storage.");
  }
  const id = Array.from(crypto.randomBytes(32), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  authStorage.storePendingXSyncConnect({
    id,
    expiresAt: Date.now() + X_SYNC_CONNECT_REQUEST_TTL_MS,
  });
  return id;
}

function takeXSyncConnectRequest(
  authStorage: Pick<
    AuthStorage,
    "getPendingXSyncConnect" | "clearPendingXSyncConnect"
  >,
  id: string | null,
): boolean {
  const pending = authStorage.getPendingXSyncConnect();
  if (!pending) return false;
  const expired = pending.expiresAt <= Date.now();
  if (!expired && pending.id !== id) return false;
  authStorage.clearPendingXSyncConnect();
  return !expired;
}

export async function consumeXSyncConnectProviderToken(
  authStorage: Pick<AuthStorage, "consumeXSyncConnectProviderToken">,
): Promise<{
  providerToken: string;
  providerRefreshToken: string | null;
} | null> {
  const value = authStorage.consumeXSyncConnectProviderToken();
  const providerToken = value?.providerToken.trim();
  if (!providerToken || (value?.expiresAt ?? 0) < Date.now()) {
    return null;
  }
  return {
    providerToken,
    providerRefreshToken: value?.providerRefreshToken?.trim() || null,
  };
}
