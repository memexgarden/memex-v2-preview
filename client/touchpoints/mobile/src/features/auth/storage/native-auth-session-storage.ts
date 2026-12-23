import {
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { canonicalMobileBackendOrigin } from "~/features/core/utils/backend-origin";
import type {
  NativeAuthSessionAsyncStorage,
  NativeAuthSessionStorageInterface,
  NativeAuthSessionStorageOptions,
} from "./types";

const NATIVE_AUTH_SESSION_STORAGE_KEY = "memex-mobile-native-auth-session-v1";
const NATIVE_AUTH_SESSION_SCOPED_STORAGE_KEY_PREFIX =
  "memex-mobile-native-auth-session-v2";

export function createNativeAuthSessionStorageScope(params: {
  dashboardUrl?: string;
  backendOrigin?: string;
  usesProductionBackend: boolean;
}): string {
  const origin = params.backendOrigin?.trim();
  const storageBackend = origin
    ? canonicalMobileBackendOrigin(origin)
    : "missing-backend-origin";
  return [
    params.usesProductionBackend ? "production" : "development",
    storageBackend,
    params.dashboardUrl?.trim() || "default-dashboard-url",
  ].join("|");
}

interface StoredNativeAuthSession {
  v: 2;
  storageScope: string;
  session: AuthSessionPayload;
}

function getStorageScopeKey(storageScope: string): string {
  return storageScope
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function isStoredNativeAuthSession(
  value: unknown,
  storageScope: string,
): value is StoredNativeAuthSession {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<StoredNativeAuthSession>;
  return (
    candidate.v === 2 &&
    candidate.storageScope === storageScope &&
    isAuthSessionPayload(candidate.session)
  );
}

function isAuthSessionPayload(value: unknown): value is AuthSessionPayload {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<AuthSessionPayload>;
  return (
    typeof candidate.accessToken === "string" &&
    typeof candidate.refreshToken === "string" &&
    (candidate.expiresAt == null || typeof candidate.expiresAt === "number") &&
    (candidate.tokenType == null || typeof candidate.tokenType === "string") &&
    (candidate.providerToken == null ||
      typeof candidate.providerToken === "string") &&
    (candidate.providerRefreshToken == null ||
      typeof candidate.providerRefreshToken === "string")
  );
}

export class NativeAuthSessionStorage implements NativeAuthSessionStorageInterface {
  private readonly scopedStorageKey: string;

  constructor(
    private readonly deps: NativeAuthSessionStorageOptions & {
      asyncStorage: NativeAuthSessionAsyncStorage;
    },
  ) {
    this.scopedStorageKey = `${NATIVE_AUTH_SESSION_SCOPED_STORAGE_KEY_PREFIX}:${getStorageScopeKey(deps.storageScope) || "default"}`;
  }

  async getAuthSession(
    read?: StorageReadOptions,
  ): Promise<AuthSessionPayload | null> {
    const storedValue = await readStorage(read, () =>
      this.deps.asyncStorage.getItem(this.scopedStorageKey),
    );

    if (!storedValue) {
      return null;
    }

    try {
      const parsed = JSON.parse(storedValue);
      return isStoredNativeAuthSession(parsed, this.deps.storageScope)
        ? parsed.session
        : null;
    } catch {
      return null;
    }
  }

  async setAuthSession(session: AuthSessionPayload | null): Promise<void> {
    if (!session) {
      await Promise.all([
        this.deps.asyncStorage.removeItem(this.scopedStorageKey),
        this.deps.asyncStorage.removeItem(NATIVE_AUTH_SESSION_STORAGE_KEY),
      ]);
      return;
    }

    await this.deps.asyncStorage.setItem(
      this.scopedStorageKey,
      JSON.stringify({
        v: 2,
        storageScope: this.deps.storageScope,
        session,
      } satisfies StoredNativeAuthSession),
    );
  }
}
