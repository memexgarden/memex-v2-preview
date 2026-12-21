import type { BackendDatabaseClient } from '../../../types/database'
import type { AnnotationsStorageInterface } from '../types'

export class AnnotationsStorage implements AnnotationsStorageInterface {
    constructor(private readonly db: BackendDatabaseClient) {}

    async listReferencedContentIds(
        annotationContentId: string,
    ): Promise<string[]> {
        const { data, error } = await this.db
            .from('content_entities_relationships')
            .select('target_id')
            .eq('source_id', annotationContentId)

        if (error) {
            throw error
        }

        return [
            ...new Set(
                (data ?? [])
                    .map((row) => row.target_id)
                    .filter(
                        (id): id is string =>
                            typeof id === 'string' && id.length > 0,
                    ),
            ),
        ]
    }
}
