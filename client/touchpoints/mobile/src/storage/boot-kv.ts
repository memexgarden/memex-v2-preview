import AsyncStorage from '@react-native-async-storage/async-storage'
import type { MMKV } from 'react-native-mmkv'
import {
    SHELL_COLOR_THEME_PREFERENCE_STORAGE_KEY,
    SHELL_COLOR_THEME_STORAGE_KEY,
} from '~/features/global-ui-state/storage'
import type { MobileStorageModules } from './types'

export const SELECTED_MOBILE_ORIGIN_KEY = 'memex-mobile-selected-origin:v1'
const MIGRATION_SENTINEL_KEY = 'memex.bootKvMigrated.v1'
const BOOT_KEYS = [
    SELECTED_MOBILE_ORIGIN_KEY,
    SHELL_COLOR_THEME_STORAGE_KEY,
    SHELL_COLOR_THEME_PREFERENCE_STORAGE_KEY,
]
const isBootKey = (key: string) => BOOT_KEYS.includes(key)

export interface BootStorage {
    asyncStorage: MobileStorageModules['asyncStorage']
    values: ReadonlyMap<string, string | null>
    /** Set when the binary has no usable MMKV module, so boot keys fall back to AsyncStorage. */
    bootKvError?: unknown
}

let bootKv: { mmkv: MMKV } | { error: unknown } | undefined

function getBootKv() {
    if (!bootKv) {
        try {
            // Lazy require: the module throws at import time when the binary lacks Nitro (Expo Go, older binaries receiving this update over the air), and a dynamic import would make boot async.
            const { createMMKV } =
                // oxlint-disable-next-line typescript/no-require-imports
                require('react-native-mmkv') as typeof import('react-native-mmkv')
            bootKv = { mmkv: createMMKV({ id: 'memex-boot-kv' }) }
        } catch (error) {
            bootKv = { error }
        }
    }
    return bootKv
}

// MMKV holds the boot keys; AsyncStorage keeps a mirror so a binary without MMKV still reads the latest values.
function createMmkvAsyncStorage(
    mmkv: MMKV,
): MobileStorageModules['asyncStorage'] {
    return {
        getItem(key) {
            return isBootKey(key)
                ? Promise.resolve(mmkv.getString(key) ?? null)
                : AsyncStorage.getItem(key)
        },
        setItem(key, value) {
            if (isBootKey(key)) mmkv.set(key, value)
            return AsyncStorage.setItem(key, value)
        },
        removeItem(key) {
            if (isBootKey(key)) mmkv.remove(key)
            return AsyncStorage.removeItem(key)
        },
    }
}

function createMmkvBootStorage(mmkv: MMKV): BootStorage {
    return {
        asyncStorage: createMmkvAsyncStorage(mmkv),
        values: new Map(
            BOOT_KEYS.map((key) => [key, mmkv.getString(key) ?? null]),
        ),
    }
}

/** Reads the boot keys without awaiting, once they have been migrated to MMKV. */
export function readBootStorageSync(): BootStorage | null {
    const kv = getBootKv()
    return 'mmkv' in kv && kv.mmkv.getString(MIGRATION_SENTINEL_KEY) === '1'
        ? createMmkvBootStorage(kv.mmkv)
        : null
}

export async function readBootStorage(): Promise<BootStorage> {
    const migrated = readBootStorageSync()
    if (migrated) return migrated

    const values = new Map(await AsyncStorage.multiGet(BOOT_KEYS))
    const kv = getBootKv()
    if ('mmkv' in kv) {
        for (const key of BOOT_KEYS) {
            const value = values.get(key)
            if (value == null) kv.mmkv.remove(key)
            else kv.mmkv.set(key, value)
        }
        kv.mmkv.set(MIGRATION_SENTINEL_KEY, '1')
        return createMmkvBootStorage(kv.mmkv)
    }

    // Once a key changes, let native storage order subsequent reads and writes.
    return {
        values,
        bootKvError: kv.error,
        asyncStorage: {
            getItem(key) {
                const value = values.get(key)
                return value === undefined
                    ? AsyncStorage.getItem(key)
                    : Promise.resolve(value)
            },
            setItem(key, value) {
                values.delete(key)
                return AsyncStorage.setItem(key, value)
            },
            removeItem(key) {
                values.delete(key)
                return AsyncStorage.removeItem(key)
            },
        },
    }
}

/** Storage for boot keys outside the preloaded startup storage. */
export function getBootKeyStorage(): MobileStorageModules['asyncStorage'] {
    const kv = getBootKv()
    return 'mmkv' in kv ? createMmkvAsyncStorage(kv.mmkv) : AsyncStorage
}
