import type { Database } from '@app/common/storage/database.types'
import type { BackendDatabaseClient } from '../../../types/database'
import type { PdfMetadata } from '../types'
import type { ObjectStorageServiceInterface } from '../../../services/object-storage'

type Tables = Database['public']['Tables']
type Functions = Database['public']['Functions']

function getErrorMessage(error: unknown) {
    if (error instanceof Error && error.message.trim()) {
        return error.message
    }
    if (
        error &&
        typeof error === 'object' &&
        'message' in error &&
        typeof error.message === 'string'
    ) {
        return error.message
    }
    return String(error)
}

function throwStorageError(error: unknown, context: string) {
    if (!error) {
        return
    }
    if (error instanceof Error) {
        if (!error.message.startsWith(`${context}:`)) {
            error.message = `${context}: ${error.message}`
        }
        throw error
    }
    const wrapped = new Error(`${context}: ${getErrorMessage(error)}`)
    wrapped.cause = error
    if (error && typeof error === 'object') {
        for (const key of ['code', 'details', 'hint']) {
            if (key in error) {
                Object.assign(wrapped, { [key]: Reflect.get(error, key) })
            }
        }
    }
    throw wrapped
}

export class PdfIngestionStorage {
    constructor(
        private readonly db: BackendDatabaseClient,
        private readonly objectStorage: ObjectStorageServiceInterface,
    ) {}

    async uploadObject({
        bucket,
        path,
        bytes,
        contentType,
        context,
        ownerUserId,
        pendingSourcePath,
    }: {
        bucket: string
        path: string
        bytes: Uint8Array
        contentType: string
        context?: string
        ownerUserId?: string
        pendingSourcePath?: string
    }) {
        const { error } = await this.objectStorage.upload({
            bucket: bucket,
            path: path,
            body: bytes,
            contentType: contentType,
            ownerUserId,
            pendingSourcePath,
            upsert: true,
        })
        throwStorageError(error, context ?? `Failed to upload ${contentType}`)
    }

    async downloadObject({ bucket, path }: { bucket: string; path: string }) {
        const { data, error } = await this.objectStorage.download({
            bucket: bucket,
            path: path,
        })
        return { data, error }
    }

    async removeObjects({
        bucket,
        paths,
    }: {
        bucket: string
        paths: string[]
    }) {
        const { error } = await this.objectStorage.remove({
            bucket: bucket,
            paths: paths,
        })
        return error ?? null
    }

    async moveObject({
        bucket,
        fromPath,
        toPath,
    }: {
        bucket: string
        fromPath: string
        toPath: string
    }) {
        const { error } = await this.objectStorage.move({
            bucket: bucket,
            fromPath: fromPath,
            toPath: toPath,
        })
        return error ?? null
    }

    async getContentEntityMetadata(
        contentEntityId: string,
    ): Promise<PdfMetadata> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('metadata')
            .eq('id', contentEntityId)
            .maybeSingle()
        throwStorageError(error, 'Failed to load content entity metadata')
        const metadata = data?.metadata
        return metadata &&
            typeof metadata === 'object' &&
            !Array.isArray(metadata)
            ? metadata
            : {}
    }

    async updateContentEntity(
        contentEntityId: string,
        patch: Tables['content_entities']['Update'],
        context: string,
    ) {
        const { error } = await this.db
            .from('content_entities')
            .update(patch)
            .eq('id', contentEntityId)
        if (error) {
            try {
                throwStorageError(error, context)
            } catch (wrapped) {
                return { error: wrapped }
            }
        }
        return { error: null }
    }

    async findPdfContentEntityById(contentEntityId: string) {
        const { data, error } = await this.db
            .from('content_entities')
            .select(
                'id, type, external_id, user_id, metadata, lifecycle_status, created_at, updated_at',
            )
            .eq('id', contentEntityId)
            .eq('type', 'pdf')
            .maybeSingle()
        throwStorageError(error, 'Failed to look up final PDF entity by id')
        return data ?? null
    }

    async findPdfContentEntityByFingerprint(fingerprint: string) {
        const { data, error } = await this.db
            .from('content_entities')
            .select(
                'id, type, external_id, user_id, metadata, lifecycle_status, created_at, updated_at',
            )
            .eq('type', 'pdf')
            .eq('external_id', fingerprint)
            .maybeSingle()
        throwStorageError(
            error,
            'Failed to look up final PDF entity by fingerprint',
        )
        return data ?? null
    }

    async insertContentEntity(row: Tables['content_entities']['Insert']) {
        const { error } = await this.db.from('content_entities').insert(row)
        throwStorageError(error, 'Failed to insert canonical PDF entity')
    }

    async deleteContentEntity(contentEntityId: string) {
        const { error } = await this.db
            .from('content_entities')
            .delete()
            .eq('id', contentEntityId)
        throwStorageError(
            error,
            'Failed to delete superseded provisional PDF entity',
        )
    }

    async findActiveIngestionJob(contentEntityId: string) {
        const { data, error } = await this.db
            .from('pdf_ingestion_jobs')
            .select('id')
            .eq('content_entity_id', contentEntityId)
            .in('status', ['pending', 'running'])
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle()
        throwStorageError(error, 'Failed to look up PDF ingestion job')
        return data ?? null
    }

    async insertIngestionJob(row: Tables['pdf_ingestion_jobs']['Insert']) {
        const { data, error } = await this.db
            .from('pdf_ingestion_jobs')
            .insert(row)
            .select('id')
            .single()
        throwStorageError(error, 'Failed to create PDF ingestion job')
        return data
    }

    async getIngestionJob(jobId: string) {
        const { data, error } = await this.db
            .from('pdf_ingestion_jobs')
            .select(
                'id, user_id, content_entity_id, status, model, transcription_prompt, source_storage_path, include_extracted_images, processed_pages, total_pages, usage, started_at, options',
            )
            .eq('id', jobId)
            .maybeSingle()
        throwStorageError(error, 'Failed to fetch PDF ingestion job')
        return data ?? null
    }

    async updateIngestionJob(
        jobId: string,
        patch: Tables['pdf_ingestion_jobs']['Update'],
        context: string,
    ) {
        const { error } = await this.db
            .from('pdf_ingestion_jobs')
            .update(patch)
            .eq('id', jobId)
        throwStorageError(error, context)
    }

    async linkUserContent(row: Tables['user_content_entities']['Insert']) {
        const { error } = await this.db
            .from('user_content_entities')
            .upsert(row, {
                onConflict: 'user_id,content_id',
                ignoreDuplicates: true,
            })
        throwStorageError(error, 'Failed to link user to final PDF entity')
    }

    async listDocumentPagesForMetadata(
        contentEntityId: string,
        requiredPageCount: number,
    ) {
        const { data, error } = await this.db
            .from('pdf_document_pages')
            .select('page_number, text')
            .eq('content_entity_id', contentEntityId)
            .lte('page_number', requiredPageCount)
            .order('page_number', { ascending: true })
        throwStorageError(
            error,
            'Failed to load PDF pages for metadata extraction',
        )
        return data ?? []
    }

    async upsertDocumentPage(row: Tables['pdf_document_pages']['Insert']) {
        const { error } = await this.db
            .from('pdf_document_pages')
            .upsert(row, { onConflict: 'content_entity_id,page_number' })
        throwStorageError(error, 'Failed to upsert PDF page text')
    }

    async listPendingAutoTaggingRequests(contentEntityId: string) {
        const { data, error } = await this.db
            .from('content_processing_requests')
            .select('id, user_id')
            .eq('content_entity_id', contentEntityId)
            .eq('content_type', 'pdf')
            .in('overall_status', ['queued', 'running'])
            .in('auto_tagging_status', ['pending', 'running'])
        throwStorageError(
            error,
            'Failed to fetch pending PDF auto-tagging requests',
        )
        return data ?? []
    }

    async seedPageJobs(
        args: Functions['seed_pdf_ingestion_page_jobs']['Args'],
    ) {
        const { error } = await this.db.rpc(
            'seed_pdf_ingestion_page_jobs',
            args,
        )
        throwStorageError(error, 'Failed to seed PDF ingestion page jobs')
    }

    async syncPageJobsFromPages(jobId: string) {
        const { error } = await this.db.rpc(
            'sync_pdf_ingestion_page_jobs_from_pages',
            { p_ingestion_job_id: jobId },
        )
        throwStorageError(
            error,
            'Failed to sync PDF ingestion page jobs from existing pages',
        )
    }

    async applyPageJobOutcomes(
        args: Functions['apply_pdf_ingestion_page_job_outcomes']['Args'],
    ) {
        const { error } = await this.db.rpc(
            'apply_pdf_ingestion_page_job_outcomes',
            args,
        )
        throwStorageError(
            error,
            'Failed to apply PDF ingestion page job outcomes',
        )
    }

    async claimPageJobs(
        args: Functions['claim_pdf_ingestion_page_jobs']['Args'],
    ) {
        const { data, error } = await this.db.rpc(
            'claim_pdf_ingestion_page_jobs',
            args,
        )
        throwStorageError(error, 'Failed to claim PDF ingestion page jobs')
        return data ?? []
    }

    async summarizePageJobs(jobId: string) {
        const { data, error } = await this.db.rpc(
            'summarize_pdf_ingestion_page_jobs',
            { p_ingestion_job_id: jobId },
        )
        throwStorageError(error, 'Failed to summarize PDF ingestion page jobs')
        return data ?? []
    }

    async claimIngestionJobs({
        limit,
        staleAfter,
    }: {
        limit: number
        staleAfter: string
    }) {
        const { data, error } = await this.db.rpc('claim_pdf_ingestion_jobs', {
            p_limit: limit,
            p_stale_after: staleAfter,
        })
        throwStorageError(error, 'Failed to claim PDF ingestion jobs')
        return data ?? []
    }
}

export type PdfIngestionStorageInterface = Pick<
    PdfIngestionStorage,
    keyof PdfIngestionStorage
>
