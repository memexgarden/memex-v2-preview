import type { StorageQuotaStorage } from '../storage/storage-quota-storage'
import type { StorageQuotaRequest } from '../types'

export class StorageQuotaLogic {
    constructor(private readonly storage: Pick<StorageQuotaStorage, 'apply'>) {}

    async execute(request: StorageQuotaRequest) {
        const result = await this.storage.apply(request)
        if (
            !result ||
            typeof result !== 'object' ||
            Array.isArray(result) ||
            typeof result.status !== 'string'
        ) {
            throw new Error('Invalid storage quota response')
        }
        return result
    }
}
