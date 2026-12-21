export type ContentEntityRelationshipType =
    | 'reference'
    | 'reply'
    | 'chunks'
    | 'selector'
    | null

export type ContentEntityRelationshipInput = {
    sourceContentId: string
    targetContentId: string
    relationshipType?: ContentEntityRelationshipType
    replaceExistingTargets?: boolean
}

export interface ContentEntityRelationshipPersistence {
    resolveContentEntityIdForUser(params: {
        userId: string
        idOrContentId: string
    }): Promise<string | undefined>
    upsertRelationship(params: ContentEntityRelationshipInput): Promise<void>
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

export async function upsertContentEntityRelationshipWorkflow(
    params: ContentEntityRelationshipInput,
    persistence: ContentEntityRelationshipPersistence,
): Promise<void> {
    await persistence.upsertRelationship(params)
}

export async function saveUserLibraryReferenceWorkflow(
    params: {
        userId: string
        sourceLibraryId: string
        targetLibraryId: string
        relationshipType?: ContentEntityRelationshipType
        replaceExistingTargets?: boolean
    },
    persistence: ContentEntityRelationshipPersistence,
): Promise<void> {
    const [sourceContentId, targetContentId] = await Promise.all([
        persistence.resolveContentEntityIdForUser({
            userId: params.userId,
            idOrContentId: params.sourceLibraryId,
        }),
        persistence.resolveContentEntityIdForUser({
            userId: params.userId,
            idOrContentId: params.targetLibraryId,
        }),
    ])
    if (!sourceContentId) {
        throw new Error(
            `Failed to resolve source content entity id for "${params.sourceLibraryId}"`,
        )
    }
    if (!targetContentId) {
        throw new Error(
            `Failed to resolve target content entity id for "${params.targetLibraryId}"`,
        )
    }

    const relationship = {
        sourceContentId,
        targetContentId,
        relationshipType: params.relationshipType,
        replaceExistingTargets: params.replaceExistingTargets,
    }
    for (let attempt = 0; attempt < 50; attempt += 1) {
        try {
            await persistence.upsertRelationship(relationship)
            return
        } catch (error) {
            if (!isProvisioningDelayError(error) || attempt === 49) {
                console.error('Failed to create user library reference:', error)
                throw error
            }
            await delay(200)
        }
    }
}
