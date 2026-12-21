import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '~/features/core/logic/types'
import { getErrorMessage } from '../../../functions/utils/error-message'
import type { IndexContentResult } from '../indexing/shared/types'
import type { ChatThreadIndexingJob } from '../storage/chat-thread-indexing-storage'

const DEFAULT_BATCH_SIZE = 10

export interface ChatThreadIndexingDrainResult {
    claimed: number
    succeeded: number
    failed: number
}

interface ChatThreadIndexingQueueDeps extends BackendLogicProps<
    'chatThreadIndexing',
    'backendSentry'
> {
    indexThread: (threadId: string) => Promise<IndexContentResult>
}

export class ChatThreadIndexingQueueLogic extends Logic<
    ChatThreadIndexingQueueDeps,
    Record<string, never>
> {
    constructor(deps: ChatThreadIndexingQueueDeps) {
        super({ deps, initialState: {} })
    }

    async drain(
        options: { batchSize?: number } = {},
    ): Promise<ChatThreadIndexingDrainResult> {
        const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE
        let claimed = 0
        let succeeded = 0
        let failed = 0

        while (true) {
            const jobs = await this.deps.storage.chatThreadIndexing.claimJobs({
                limit: batchSize,
            })
            if (jobs.length === 0) {
                break
            }

            claimed += jobs.length
            for (const job of jobs) {
                const ok = await this.processJob(job)
                if (ok) {
                    succeeded += 1
                } else {
                    failed += 1
                }
            }

            if (jobs.length < batchSize) {
                break
            }
        }

        return { claimed, succeeded, failed }
    }

    private async processJob(job: ChatThreadIndexingJob): Promise<boolean> {
        try {
            const result = await this.deps.indexThread(job.thread_id)
            if (!result.success) {
                throw new Error(
                    result.message ??
                        `Chat thread indexing failed for ${job.thread_id}`,
                )
            }

            await this.deps.storage.chatThreadIndexing.finishJob({
                threadId: job.thread_id,
                claimId: job.claim_id,
                succeeded: true,
            })
            return true
        } catch (error) {
            const errorMessage = await getErrorMessage(error)
            this.deps.services.backendSentry.captureException(error, {
                context: 'search.chat-thread-indexing-queue',
                extras: {
                    threadId: job.thread_id,
                    claimId: job.claim_id,
                    claimRevision: job.claim_revision,
                    attempts: job.attempts,
                },
            })
            await this.deps.storage.chatThreadIndexing.finishJob({
                threadId: job.thread_id,
                claimId: job.claim_id,
                succeeded: false,
                errorMessage,
            })
            return false
        }
    }
}
