import type { BackendDatabaseClient } from '../../../types/database'

export interface LinkedInContentRow {
    id: string
    type: string
    metadata: unknown
}

export class LinkedInStorage {
    constructor(private readonly db: BackendDatabaseClient) {}

    async getContentEntity(
        entityId: string,
    ): Promise<LinkedInContentRow | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, metadata')
            .eq('id', entityId)
            .maybeSingle()

        if (error) {
            throw error
        }
        return data
    }
}
