import type { BackendDatabaseClient } from '../../../types/database'
import type { StorageQuotaRequest } from '../types'

export class StorageQuotaStorage {
    constructor(private readonly db: BackendDatabaseClient) {}

    async apply(request: StorageQuotaRequest) {
        const { data, error } = await this.db.rpc('memex_storage_quota', {
            p_request: request,
        })
        if (error) throw error
        return data
    }
}
