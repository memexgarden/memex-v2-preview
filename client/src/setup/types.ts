import type { CommonStorageModules } from '@app/common/storage/types'
import type { CommonClientServices } from '../services/types'

export interface CommonAppDependencies {
    services: CommonClientServices
    storage: CommonStorageModules
}
