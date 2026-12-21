import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import type { Database as EdgeDatabase } from '../_shared/vendored/common/storage/database.types.ts'

export type ClaimedPdfEmbeddingJob = {
    job_id: string
}

export interface PdfEmbeddingJobStorageInterface {
    claimJobs(limit: number): Promise<ClaimedPdfEmbeddingJob[]>
}

export class PdfEmbeddingJobStorage implements PdfEmbeddingJobStorageInterface {
    constructor(private readonly db: SupabaseClient<EdgeDatabase>) {}

    async claimJobs(limit: number): Promise<ClaimedPdfEmbeddingJob[]> {
        const { data, error } = await this.db.rpc('claim_pdf_embedding_jobs', {
            p_limit: limit,
        })

        if (error != null) {
            throw error
        }

        return data ?? []
    }
}
