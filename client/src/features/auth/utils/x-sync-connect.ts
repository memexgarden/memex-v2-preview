import { Effect } from "effect";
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

export function storeXSyncConnectProviderToken(
  authStorage: StoreTokenStorage,
  params: {
    search: string;
    providerToken: string | null | undefined;
    providerRefreshToken?: string | null;
  },
): Effect.Effect<void, unknown> {
  return Effect.try({
    try: () => {
      const providerToken = params.providerToken?.trim();
      const searchParams = new URLSearchParams(params.search);
      if (!providerToken || searchParams.get("xSyncConnect") !== "1") {
        return;
      }
      // Any site can link here with the provider token of an X account it
      // controls. Only the top-level return of a connect this tab started counts.
      if (typeof window === "undefined" || window.top !== window.self) {
        return;
      }
      const pending = takeXSyncConnectRequest(
        authStorage,
        searchParams.get("xSyncConnectId"),
      );
      if (!pending) {
        return;
      }
      authStorage.storeXSyncConnectProviderToken({
        userId: pending.userId,
        providerToken,
        providerRefreshToken: params.providerRefreshToken?.trim() || null,
        expiresAt: Date.now() + X_SYNC_CONNECT_PROVIDER_TOKEN_TTL_MS,
      });
    },
    catch: (error) => error,
  });
}

export function storeXSyncConnectProviderTokenFromUrl(
  authStorage: StoreTokenStorage,
  params: {
    search: string;
    hash: string;
  },
): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    const hashParams = new URLSearchParams(params.hash.replace(/^#/, ""));
    return storeXSyncConnectProviderToken(authStorage, {
      search: params.search,
      providerToken: hashParams.get("provider_token"),
      providerRefreshToken: hashParams.get("provider_refresh_token"),
    });
  });
}

/** Starts an X sync connect in this tab; its return URL carries the id. */
export function startXSyncConnect({
  authStorage,
  crypto,
  userId,
}: {
  authStorage: Pick<
    AuthStorage,
    "isSessionStorageAvailable" | "storePendingXSyncConnect"
  >;
  crypto: Pick<Deps["services"]["crypto"], "randomBytes">;
  userId: string;
}): Effect.Effect<string, unknown> {
  return Effect.try({
    try: () => {
      if (!authStorage.isSessionStorageAvailable) {
        throw new Error("X sync needs session storage.");
      }
      const id = Array.from(crypto.randomBytes(32), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      authStorage.storePendingXSyncConnect({
        id,
        userId,
        expiresAt: Date.now() + X_SYNC_CONNECT_REQUEST_TTL_MS,
      });
      return id;
    },
    catch: (error) => error,
  });
}

function takeXSyncConnectRequest(
  authStorage: Pick<
    AuthStorage,
    "getPendingXSyncConnect" | "clearPendingXSyncConnect"
  >,
  id: string | null,
) {
  const pending = authStorage.getPendingXSyncConnect();
  if (!pending) return null;
  const expired = pending.expiresAt <= Date.now();
  if (!expired && pending.id !== id) return null;
  authStorage.clearPendingXSyncConnect();
  return expired ? null : pending;
}

export function consumeXSyncConnectProviderToken(
  authStorage: Pick<AuthStorage, "consumeXSyncConnectProviderToken">,
  params: { userId: string },
): Effect.Effect<
  {
    providerToken: string;
    providerRefreshToken: string | null;
  } | null,
  unknown
> {
  return Effect.try({
    try: () => {
      const value = authStorage.consumeXSyncConnectProviderToken();
      const providerToken = value?.providerToken.trim();
      if (
        !value ||
        value.userId !== params.userId ||
        !providerToken ||
        value.expiresAt < Date.now()
      ) {
        return null;
      }
      return {
        providerToken,
        providerRefreshToken: value.providerRefreshToken?.trim() || null,
      };
    },
    catch: (error) => error,
  });
}
