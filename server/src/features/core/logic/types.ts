import type { BackendServicesModules } from '../../../services/types'
import type { BackendStorageModules } from '../../../storage/types'

export type BackendLogicProps<
    StorageKeys extends keyof BackendStorageModules = never,
    ServiceKeys extends keyof BackendServicesModules = never,
> = {
    storage: Pick<BackendStorageModules, StorageKeys>
    services: Pick<BackendServicesModules, ServiceKeys>
}
