import type { AppDependencies } from './types'
import { setupTestServices, setupTestStorage } from '~/services/tests'
import { setupBackgrounds } from '~/background'
import type { MobileStorageModules } from '~/storage/types'

export function setupDependencies(): AppDependencies & {
    storage: MobileStorageModules
} {
    const services = setupTestServices()
    const storage = setupTestStorage()

    return {
        services,
        storage,
        background: setupBackgrounds(services, storage),
    }
}
