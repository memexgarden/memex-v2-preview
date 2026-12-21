import {
    mapLegacyUserOwnedWebContentIdDeterministic,
    mapUserOwnedContentIdDeterministic,
} from '../id-policy'

export function getWebLookupIds(params: {
    userId: string
    externalId: string
}) {
    return Promise.all([
        mapUserOwnedContentIdDeterministic({ ...params, type: 'web' }),
        mapLegacyUserOwnedWebContentIdDeterministic(params),
    ])
}

export async function getOrderedWebLookupIds(params: {
    userId: string
    externalId: string
    candidateEntities: Array<{ id: string; user_id: string | null }>
    candidateEntityIds: string[]
}) {
    const [currentUserOwnedContentId, legacyUserOwnedContentId] =
        await getWebLookupIds(params)
    const userOwnedCandidateIds = params.candidateEntities
        .filter((entity) => entity.user_id === params.userId)
        .map((entity) => entity.id)
    const globalCandidateIds = params.candidateEntities
        .filter((entity) => entity.user_id == null)
        .map((entity) => entity.id)
    const knownCandidateIds = new Set([
        ...userOwnedCandidateIds,
        ...globalCandidateIds,
    ])
    const unknownCandidateIds = params.candidateEntityIds.filter(
        (id) => !knownCandidateIds.has(id),
    )
    return [
        currentUserOwnedContentId,
        ...userOwnedCandidateIds.filter(
            (id) =>
                id !== currentUserOwnedContentId &&
                id !== legacyUserOwnedContentId,
        ),
        legacyUserOwnedContentId,
        ...unknownCandidateIds.filter(
            (id) =>
                id !== currentUserOwnedContentId &&
                id !== legacyUserOwnedContentId,
        ),
        ...globalCandidateIds.filter(
            (id) =>
                id !== currentUserOwnedContentId &&
                id !== legacyUserOwnedContentId,
        ),
    ]
}
