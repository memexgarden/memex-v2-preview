import {
    isUuidString,
    mapUserLibraryIdDeterministic,
} from '@app/common/features/page-interactions/id-policy'

export type SaveUserLibraryEntryInput = {
    userId: string
    contentEntityId: string
    userLibraryId?: string
    now?: number
    chargeMicros?: number
}

export interface UserLibraryEntryPersistence {
    findByContentId(params: {
        userId: string
        contentEntityId: string
    }): Promise<string | null>
    create(params: {
        userId: string
        userLibraryId: string
        contentEntityId: string
        now?: number
        chargeMicros?: number
    }): Promise<{ id: string; isNew: boolean }>
}

function isUniqueViolationError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false
    const maybeError = error as { code?: string; message?: string }
    return (
        maybeError.code === '23505' ||
        maybeError.message?.toLowerCase().includes('duplicate key') === true
    )
}

function isProvisioningDelayError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false
    const message = String(
        (error as { message?: unknown }).message ?? '',
    ).toLowerCase()
    return (
        message.includes('user_content_entities_user_id_fkey') ||
        message.includes('user_profiles_id_fkey') ||
        message.includes('user_tags_user_id_fkey') ||
        message.includes('user_content_entity_references_user_id_fkey') ||
        message.includes('is not present in table "users"')
    )
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function saveUserLibraryEntryWorkflow(
    params: SaveUserLibraryEntryInput,
    persistence: UserLibraryEntryPersistence,
): Promise<{ libraryId: string; isNew: boolean }> {
    const requestedLibraryId = params.userLibraryId?.trim() || undefined
    if (requestedLibraryId != null && !isUuidString(requestedLibraryId)) {
        throw new Error(`Invalid user library ID "${requestedLibraryId}"`)
    }

    const existingId = await persistence.findByContentId(params)
    if (existingId) return { libraryId: existingId, isNew: false }

    const userLibraryId =
        requestedLibraryId ??
        (await mapUserLibraryIdDeterministic({
            userId: params.userId,
            contentId: params.contentEntityId,
        }))

    for (let attempt = 0; attempt < 50; attempt += 1) {
        try {
            const saved = await persistence.create({
                userId: params.userId,
                userLibraryId,
                contentEntityId: params.contentEntityId,
                now: params.now,
                chargeMicros: params.chargeMicros,
            })
            return { libraryId: saved.id, isNew: saved.isNew }
        } catch (error) {
            if (isUniqueViolationError(error)) {
                const conflictingId = await persistence.findByContentId(params)
                if (!conflictingId) throw error
                return { libraryId: conflictingId, isNew: false }
            }
            if (!isProvisioningDelayError(error) || attempt === 49) {
                throw error
            }
            await delay(200)
        }
    }

    throw new Error('Failed to create user library entry')
}
