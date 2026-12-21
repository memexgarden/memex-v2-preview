import type {
    PreparePdfSourceUploadInput,
    PreparePdfSourceUploadOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type { BackendStorageModules } from '../../../storage/types'
import { mapPdfTemporaryUploadIdDeterministic } from '@app/common/features/page-interactions/id-policy'

const PDF_SOURCE_STORAGE_BUCKET = 'pdf-assets'

function normalizePdfSourceFileName(sourceFileName?: string): string {
    const trimmed = sourceFileName?.trim()
    const fallback = 'source.pdf'
    if (!trimmed) {
        return fallback
    }

    const withoutPath = trimmed.replaceAll('\\', '/').split('/').pop()?.trim()
    if (!withoutPath || withoutPath === '.' || withoutPath === '..') {
        return fallback
    }

    const printable = Array.from(withoutPath)
        .filter((character) => {
            const codePoint = character.codePointAt(0) ?? 0
            return codePoint >= 32
        })
        .join('')
    const sanitized = printable.replaceAll(/[^\w .()+,=@[\]{}~-]/g, '_').trim()

    return sanitized || fallback
}

export class PreparePdfSourceUploadLogic {
    constructor(
        private readonly deps: {
            storage: Pick<BackendStorageModules, 'pageInteractionObjects'>
        },
    ) {}

    async execute(params: {
        input: PreparePdfSourceUploadInput
        userId: string | null
    }): Promise<PreparePdfSourceUploadOutput> {
        const { input, userId } = params
        if (!userId) {
            throw new Error('Authentication required')
        }

        const sourceFileName = normalizePdfSourceFileName(input.sourceFileName)
        const temporaryUploadId = await mapPdfTemporaryUploadIdDeterministic({
            userId: userId,
            sourceFileName,
        })
        const storagePath = `pending/${userId}/${temporaryUploadId}/${sourceFileName}`
        const signedUpload =
            await this.deps.storage.pageInteractionObjects.createSignedUploadUrl(
                {
                    bucket: PDF_SOURCE_STORAGE_BUCKET,
                    path: storagePath,
                    upsert: true,
                },
            )
        if (!signedUpload) {
            throw new Error('Failed to create signed PDF upload URL')
        }

        return {
            bucket: PDF_SOURCE_STORAGE_BUCKET,
            temporaryUploadId,
            storagePath,
            signedUploadUrl: signedUpload.signedUrl,
            signedUploadToken: signedUpload.token,
        }
    }
}
