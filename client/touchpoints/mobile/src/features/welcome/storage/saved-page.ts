import type { CommonDataClient } from '@app/common/storage/database-client-types'

export class SavedPageStorage {
    constructor(
        private readonly deps: { client: CommonDataClient; userId: string },
    ) {}

    async getProcessingRequest(id: string) {
        const { data, error } = await this.deps.client
            .from('content_processing_requests')
            .select('content_entity_id, fetch_status, fetch_error')
            .eq('id', id)
            .eq('user_id', this.deps.userId)
            .single()
        if (error) throw error
        return data
    }
}
