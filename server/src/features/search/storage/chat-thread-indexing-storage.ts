import type { BackendDatabaseClient } from '../../../types/database'

export interface ChatThreadIndexingJob {
    thread_id: string
    claim_id: string
    claim_revision: number
    attempts: number
}

export class ChatThreadIndexingStorage {
    constructor(private readonly db: BackendDatabaseClient) {}

    async claimJobs(params?: {
        limit?: number
        leaseDuration?: string
    }): Promise<ChatThreadIndexingJob[]> {
        const { data, error } = await this.db.rpc(
            'claim_chat_thread_indexing_jobs',
            {
                ...(params?.limit != null ? { p_limit: params.limit } : {}),
                ...(params?.leaseDuration
                    ? { p_lease_duration: params.leaseDuration }
                    : {}),
            },
        )

        if (error) {
            throw error
        }

        return data ?? []
    }

    async finishJob(params: {
        threadId: string
        claimId: string
        succeeded: boolean
        errorMessage?: string
        retryDelay?: string
    }): Promise<boolean> {
        const { data, error } = await this.db.rpc(
            'finish_chat_thread_indexing_job',
            {
                p_thread_id: params.threadId,
                p_claim_id: params.claimId,
                p_succeeded: params.succeeded,
                ...(params.errorMessage !== undefined
                    ? { p_error: params.errorMessage }
                    : {}),
                ...(params.retryDelay
                    ? { p_retry_delay: params.retryDelay }
                    : {}),
            },
        )

        if (error) {
            throw error
        }

        return data === true
    }
}
