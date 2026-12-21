import AsyncStorage from '@react-native-async-storage/async-storage'
import * as ExpoFileSystem from 'expo-file-system/legacy'
import {
    NativeAuthSessionStorage,
    type NativeAuthSessionStorageOptions,
} from '~/features/auth/storage'
import {
    ShellThemeStorage,
    readPreloadedShellTheme,
} from '~/features/global-ui-state/storage'
import {
    SELECTED_MOBILE_ORIGIN_KEY,
    type BootStorage,
    readBootStorage,
    readBootStorageSync,
} from './boot-kv'
import type { MobileStorageModules } from './types'

export type { MobileStorageModules } from './types'

export interface MobileStorageDependencies {
    nativeAuthSession: NativeAuthSessionStorageOptions
    asyncStorage?: MobileStorageModules['asyncStorage']
}

/** Resolves synchronously once the boot keys live in MMKV; otherwise use `preloadMobileStorage`. */
export function preloadMobileStorageSync() {
    const boot = readBootStorageSync()
    return boot && toMobileStartupStorage(boot)
}

export async function preloadMobileStorage() {
    return toMobileStartupStorage(await readBootStorage())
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
    }
}

export function setupStorage(
    deps: MobileStorageDependencies,
): MobileStorageModules {
    const asyncStorage = deps.asyncStorage ?? AsyncStorage
    return {
        asyncStorage,
        fileSystem: ExpoFileSystem,
        nativeAuthSession: new NativeAuthSessionStorage(
            asyncStorage,
            deps.nativeAuthSession,
        ),
        shellTheme: new ShellThemeStorage(asyncStorage),
    }
}
