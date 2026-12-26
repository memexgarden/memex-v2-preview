import AsyncStorage from "@react-native-async-storage/async-storage";
import * as ExpoFileSystem from "expo-file-system/legacy";
import { NativeAuthSessionStorage } from "~/features/auth/storage/native-auth-session-storage";
import type { NativeAuthSessionStorageOptions } from "~/features/auth/storage/types";
import {
  ShellThemeStorage,
  readPreloadedShellTheme,
} from "~/features/global-ui-state/storage/shell-theme-storage";
import {
  type BootStorage,
  getBootKeyStorage,
  readBootStorage,
  readBootStorageSync,
} from "./boot-storage";
import {
  MobileInstanceStorage,
  SELECTED_MOBILE_ORIGIN_KEY,
} from "~/features/self-hosting/storage/mobile-instance-storage";
import type { MobileStorageModules } from "../storage/types";

export type { MobileStorageModules } from "../storage/types";

export interface MobileStorageDependencies {
  nativeAuthSession: NativeAuthSessionStorageOptions;
  asyncStorage?: MobileStorageModules["asyncStorage"];
}

/** Resolves synchronously once the boot keys live in MMKV; otherwise use `preloadMobileStorage`. */
export function preloadMobileStorageSync() {
  const boot = readBootStorageSync();
  return boot && toMobileStartupStorage(boot);
}

export async function preloadMobileStorage() {
  return toMobileStartupStorage(await readBootStorage());
}

function toMobileStartupStorage({
  asyncStorage,
  values,
  bootKvError,
}: BootStorage) {
  return {
    asyncStorage,
    bootKvError,
    selectedOrigin: values.get(SELECTED_MOBILE_ORIGIN_KEY) ?? null,
    preloadedTheme: readPreloadedShellTheme(values),
  };
}

export function setupMobileInstanceStorage(): MobileInstanceStorage {
  return new MobileInstanceStorage({
    asyncStorage: AsyncStorage,
    getBootKeyStorage,
  });
}

export function setupStorage(
  deps: MobileStorageDependencies,
): MobileStorageModules {
  const asyncStorage = deps.asyncStorage ?? AsyncStorage;
  return {
    asyncStorage,
    fileSystem: ExpoFileSystem,
    nativeAuthSession: new NativeAuthSessionStorage({
      ...deps.nativeAuthSession,
      asyncStorage,
    }),
    shellTheme: new ShellThemeStorage({ asyncStorage }),
  };
}
