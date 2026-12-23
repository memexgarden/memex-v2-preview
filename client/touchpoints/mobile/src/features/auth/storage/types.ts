import type { AuthSessionPayload } from "@app/common/features/auth/services/types";

export interface NativeAuthSessionAsyncStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface NativeAuthSessionStorageInterface {
  getAuthSession(): Promise<AuthSessionPayload | null>;
  setAuthSession(session: AuthSessionPayload | null): Promise<void>;
}

export interface NativeAuthSessionStorageOptions {
  storageScope: string;
}
