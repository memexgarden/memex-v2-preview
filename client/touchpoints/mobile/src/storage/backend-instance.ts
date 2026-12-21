import AsyncStorage from '@react-native-async-storage/async-storage'
import type { MemexInstanceDiscovery } from '@app/common/features/self-hosting/contracts'
import { SELECTED_MOBILE_ORIGIN_KEY, getBootKeyStorage } from './boot-kv'

const instanceKey = (origin: string) => `memex-mobile-instance:v1:${origin}`
export { SELECTED_MOBILE_ORIGIN_KEY }

export function readSelectedMobileOrigin(): Promise<string | null> {
    return getBootKeyStorage().getItem(SELECTED_MOBILE_ORIGIN_KEY)
}

export function storeSelectedMobileOrigin(
    origin: string | null,
): Promise<void> {
    const storage = getBootKeyStorage()
    return origin === null
        ? storage.removeItem(SELECTED_MOBILE_ORIGIN_KEY)
        : storage.setItem(SELECTED_MOBILE_ORIGIN_KEY, origin)
}

export async function readMobileInstance(
    origin: string,
): Promise<MemexInstanceDiscovery | null> {
    const stored = await AsyncStorage.getItem(instanceKey(origin))
    if (!stored) return null
    let value: unknown
    try {
        value = JSON.parse(stored)
    } catch {
        return null
    }
    const { memexInstanceDiscoverySchema } =
        await import('@app/common/features/self-hosting/contracts')
    const result = memexInstanceDiscoverySchema.safeParse(value)
    return result.success && result.data.publicOrigin === origin
        ? result.data
        : null
}

export function rememberMobileInstance(
    instance: MemexInstanceDiscovery,
): Promise<void> {
    return AsyncStorage.setItem(
        instanceKey(instance.publicOrigin),
        JSON.stringify(instance),
    )
}
