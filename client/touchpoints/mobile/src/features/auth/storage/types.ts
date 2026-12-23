import type { StorageReadOptions } from "@app/common/features/core/storage/storage-read";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";

export interface NativeAuthSessionAsyncStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface NativeAuthSessionStorageInterface {
  getAuthSession(read?: StorageReadOptions): Promise<AuthSessionPayload | null>;
  setAuthSession(session: AuthSessionPayload | null): Promise<void>;
}

export interface NativeAuthSessionStorageOptions {
  storageScope: string;
}
