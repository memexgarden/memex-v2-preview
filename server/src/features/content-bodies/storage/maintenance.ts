import type { Client } from 'pg'

// Keep the queue claim in the same transaction until object storage answers.
export class ContentBodyMaintenanceStorage {
    constructor(private readonly createClient: () => Client) {}

    async processDeletionBatch(params: {
        limit: number
        remove: (paths: string[]) => Promise<boolean>
        onClientError: (error: Error) => void
    }): Promise<{ removed: number; failed: number }> {
        const client = this.createClient()
        client.on('error', params.onClientError)
        try {
            await client.connect()
            await client.query('begin')
            const { rows } = await client.query<{ path: string }>(
                'select path from public.claim_unreferenced_content_body_objects($1)',
                [params.limit],
            )
            const paths = rows.map((row) => row.path)
            const removed = paths.length === 0 || (await params.remove(paths))
            if (!removed) {
                await client.query(
                    'select public.requeue_content_body_object_deletions($1)',
                    [paths],
                )
            }
            await client.query('commit')
            return {
                removed: removed ? paths.length : 0,
                failed: removed ? 0 : paths.length,
            }
        } finally {
            // Closing the connection rolls back any uncommitted claim.
            await client.end()
        }
    }
}
