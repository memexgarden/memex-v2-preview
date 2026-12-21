import type {
    SaveUserLibraryEntryInput,
    SaveUserLibraryEntryOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import { isUuidString } from '@app/common/features/page-interactions/id-policy'
import type { BackendStorageModules } from '~/storage/types'

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parsePdfPageCount(
    metadata: Record<string, unknown> | null,
): number | null {
    const raw = metadata?.page_count
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
        return Math.floor(raw)
    }
    if (typeof raw === 'string' && /^[0-9]+$/.test(raw.trim())) {
        const parsed = Number.parseInt(raw.trim(), 10)
        return parsed > 0 ? parsed : null
    }
    return null
}

function isEntityAccessibleForLibrarySave(params: {
    entity: {
        type: string
        user_id: string | null
        metadata: unknown
    }
    userId: string
}): boolean {
    if (params.entity.user_id === params.userId) {
        return true
    }

    const metadata = isPlainRecord(params.entity.metadata)
        ? params.entity.metadata
        : null

    if (params.entity.type === 'chatThread') {
        return false
    }

    if (
        params.entity.type === 'annotation' &&
        (metadata?.private === true || metadata?.private === 'true')
    ) {
        return false
    }

    if (
        params.entity.type === 'web' &&
        params.entity.user_id != null &&
        metadata?.public_web_scope === 'user-scoped-web'
    ) {
        return false
    }

    return true
}

export class SaveUserLibraryEntryLogic {
    constructor(
        private readonly deps: {
            storage: Pick<BackendStorageModules, 'pageInteractions'>
            resolveLibrarySaveChargeMicros: (params: {
                userId: string
                contentType: string
                pdfPageCount: number | null
            }) => Promise<number>
        },
    ) {}

    async execute(params: {
        input: SaveUserLibraryEntryInput
        userId: string | null
        syncSearchContentUserIds: (contentId: string) => Promise<void>
        syncSocialTargets: (
            postId: string,
            libraryId: string,
            tweet?: Record<string, unknown>,
        ) => Promise<void>
    }): Promise<SaveUserLibraryEntryOutput> {
        const { input, userId } = params
        if (!userId) {
            throw new Error('Authentication required')
        }

        const contentEntityId =
            typeof input?.contentEntityId === 'string'
                ? input.contentEntityId.trim()
                : ''
        if (!isUuidString(contentEntityId)) {
            throw new Error('contentEntityId must be a valid UUID')
        }

        const storage = this.deps.storage.pageInteractions
        const entity = await storage.getStoredContentEntity({
            contentEntityId,
        })
        if (!entity || !isEntityAccessibleForLibrarySave({ entity, userId })) {
            throw new Error(
                `Content entity not found for id ${contentEntityId}`,
            )
        }

        const metadata = isPlainRecord(entity.metadata) ? entity.metadata : null
        const chargeMicros = await this.deps.resolveLibrarySaveChargeMicros({
            userId,
            contentType: entity.type,
            pdfPageCount:
                entity.type === 'pdf' ? parsePdfPageCount(metadata) : null,
        })

        const { libraryId, isNew } = await storage.saveUserLibraryEntry({
            userId,
            contentEntityId,
            chargeMicros,
        })

        if (entity.type === 'twitter' || entity.type === 'linkedin') {
            await params.syncSocialTargets(
                contentEntityId,
                libraryId,
                entity.type === 'twitter' &&
                    entity.lifecycle_status === 'indexing-done'
                    ? (metadata ?? undefined)
                    : undefined,
            )
        }
        await params.syncSearchContentUserIds(contentEntityId)

        return { libraryId, isNew }
    }
}
