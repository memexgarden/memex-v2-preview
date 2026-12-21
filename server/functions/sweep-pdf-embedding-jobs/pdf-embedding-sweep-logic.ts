import type {
    PdfEmbeddingDispatchCredentials,
    PdfEmbeddingDispatchServiceInterface,
} from './pdf-embedding-dispatch-service.ts'
import type { PdfEmbeddingJobStorageInterface } from './pdf-embedding-job-storage.ts'

export type SweepPdfEmbeddingJobsInput = {
    batch_size?: number
}

export type SweepPdfEmbeddingJobsOutput = {
    success: boolean
    claimed: number
    triggered: number
    failed: number
}

const DEFAULT_BATCH_SIZE = 5

export class PdfEmbeddingSweepLogic {
    constructor(
        private readonly storage: PdfEmbeddingJobStorageInterface,
        private readonly dispatchService: PdfEmbeddingDispatchServiceInterface,
        private readonly logError: (message: string) => void,
    ) {}

    async execute(
        input: SweepPdfEmbeddingJobsInput,
        credentials: PdfEmbeddingDispatchCredentials,
    ): Promise<SweepPdfEmbeddingJobsOutput> {
        const batchSize = Math.max(
            1,
            Math.min(25, input.batch_size ?? DEFAULT_BATCH_SIZE),
        )
        const claimedJobs = await this.storage.claimJobs(batchSize)

        let triggered = 0
        let failed = 0

        for (const job of claimedJobs) {
            try {
                const result = await this.dispatchService.dispatchJob(
                    job.job_id,
                    credentials,
                )
                if (result.ok) {
                    triggered += 1
                    continue
                }

                failed += 1
                this.logError(
                    `[sweep-pdf-embedding-jobs] Failed to trigger process-pdf-embeddings for ${job.job_id}: status=${result.status} body=${result.responseBody}`,
                )
            } catch (error) {
                failed += 1
                const message =
                    error instanceof Error ? error.message : String(error)
                this.logError(
                    `[sweep-pdf-embedding-jobs] Failed to trigger process-pdf-embeddings for ${job.job_id}: ${message}`,
                )
            }
        }

        return {
            success: true,
            claimed: claimedJobs.length,
            triggered,
            failed,
        }
    }
}
