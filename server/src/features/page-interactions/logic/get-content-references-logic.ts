import type {
    GetContentReferencesInput,
    GetContentReferencesOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    AnnotationEntity,
    ContentReferenceSharedNoteSource,
    ContentReferences,
} from '@app/common/features/page-interactions/types'
import {
    isDeterministicUserOwnedContentType,
    mapUserOwnedContentIdDeterministic,
} from '@app/common/features/page-interactions/id-policy'
import {
    filterContentEntityReferences,
    getContentEntityReferenceIds,
} from '@app/common/features/page-interactions/types'
import { fetchWithInFilter } from '@app/common/features/search/in-filter'
import type { FunctionHandlerDeps } from '~/functions/types'
import {
    getEffectiveSharedResourceGrantRole,
    isPublicSharedResourceAccessMode,
} from '../../../utils/sharing-access'
import type { ContentEntityLookupRow } from '../storage'

type GetContentReferencesDeps = {
    storage: Pick<
        FunctionHandlerDeps['storage'],
        'pageInteractions' | 'sharing' | 'user'
    >
    services: Pick<FunctionHandlerDeps['services'], 'crypto'>
    sharingAccessWorkflow: Pick<
        FunctionHandlerDeps['sharingAccessWorkflow'],
        'resolvePublicSharedAccessContext'
    >
}

type GetContentReferencesContext = GetContentReferencesDeps &
    Pick<FunctionHandlerDeps, 'userId'>

type SharedResourceRow = NonNullable<
    Awaited<
        ReturnType<
            FunctionHandlerDeps['storage']['sharing']['getSharedResourceById']
        >
    >
>
type SharedGrantRow = NonNullable<
    Awaited<
        ReturnType<FunctionHandlerDeps['storage']['sharing']['getActiveGrant']>
    >
>

const OUTSIDE_SHARED_SCOPE_ERROR =
    'Requested content is outside the shared scope'
const MAX_ANNOTATION_ANCESTOR_DEPTH = 32

function getDeterministicContentKey(
    row: ContentEntityLookupRow,
): string | null {
    return isDeterministicUserOwnedContentType(row.type) && row.external_id
        ? `${row.type}:${row.external_id}`
        : null
}

async function listSharedRootDescendantIds(params: {
    deps: GetContentReferencesContext
    root: ContentEntityLookupRow
    ownerUserId: string
}): Promise<string[]> {
    if (params.root.type === 'chatThread') {
        return params.deps.storage.sharing.getContentEntityReferenceContentIds({
            contentEntityId: params.root.id,
        })
    }

    if (params.root.type === 'annotation') {
        const references: ContentReferences =
            await params.deps.storage.pageInteractions.getReferencedContentForUserLibraryEntry(
                params.ownerUserId,
                params.root.id,
            )
        return references.contentEntities
            .filter(
                (entity) =>
                    !(entity.type === 'annotation' && entity.private === true),
            )
            .map((entity) => entity.id)
    }

    return []
}

async function isAnnotationAttachedToSharedScope(params: {
    deps: GetContentReferencesContext
    annotationId: string
    isInSharedScope: (row: ContentEntityLookupRow) => boolean
}): Promise<boolean> {
    const visitedIds = new Set([params.annotationId])
    let annotationIds = [params.annotationId]

    for (
        let depth = 0;
        depth < MAX_ANNOTATION_ANCESTOR_DEPTH && annotationIds.length > 0;
        depth += 1
    ) {
        const targetIds = (
            await Promise.all(
                annotationIds.map((contentEntityId) =>
                    params.deps.storage.sharing.getContentEntityReferenceContentIds(
                        { contentEntityId },
                    ),
                ),
            )
        )
            .flat()
            .filter((id) => !visitedIds.has(id))
        if (targetIds.length === 0) {
            return false
        }

        const targetRows =
            await params.deps.storage.pageInteractions.listContentEntityLookupRows(
                [...new Set(targetIds)],
            )
        if (targetRows.some(params.isInSharedScope)) {
            return true
        }

        targetIds.forEach((id) => visitedIds.add(id))
        annotationIds = targetRows
            .filter((row) => row.type === 'annotation')
            .map((row) => row.id)
    }

    return false
}

type SharedContentScope = {
    deps: GetContentReferencesContext
    rootContentEntityId: string
    ownerUserId: string
    noteUserIds: string[]
}

// A share authorizes its root, the same page under a collaborator's
// deterministic id, what a shared thread or note directly references, and notes
// by the share's participants attached to any of those.
async function resolveContentIdsWithinSharedScope(
    params: SharedContentScope & {
        requestedContentIds: string[]
    },
): Promise<Map<string, string>> {
    const { deps, requestedContentIds, rootContentEntityId } = params
    const resolvedIds = new Map<string, string>()
    const requestedIds = new Set(requestedContentIds)
    if (requestedIds.delete(rootContentEntityId)) {
        resolvedIds.set(rootContentEntityId, rootContentEntityId)
    }
    if (requestedIds.size === 0) {
        return resolvedIds
    }

    const [root] =
        await deps.storage.pageInteractions.listContentEntityLookupRows([
            rootContentEntityId,
        ])
    if (!root) {
        throw new Error(OUTSIDE_SHARED_SCOPE_ERROR)
    }

    const scopeIds = new Set([
        root.id,
        ...(await listSharedRootDescendantIds({
            deps,
            root,
            ownerUserId: params.ownerUserId,
        })),
    ])
    const lookupIds = [...new Set([...scopeIds, ...requestedIds])]
    const rows =
        requestedIds.size === 1
            ? await deps.storage.pageInteractions.listContentEntityLookupRows(
                  lookupIds,
              )
            : await fetchWithInFilter({
                  ids: lookupIds,
                  fetchByIds: (ids) =>
                      deps.storage.pageInteractions.listContentEntityLookupRows(
                          ids,
                      ),
              })

    const scopeIdByDeterministicKey = new Map<string, string>()
    for (const row of rows) {
        const key = getDeterministicContentKey(row)
        if (key && scopeIds.has(row.id)) {
            scopeIdByDeterministicKey.set(key, row.id)
        }
    }
    const findScopeId = (row: ContentEntityLookupRow): string | undefined => {
        if (scopeIds.has(row.id)) {
            return row.id
        }

        const key = getDeterministicContentKey(row)
        return key ? scopeIdByDeterministicKey.get(key) : undefined
    }

    const noteUserIds = new Set([...params.noteUserIds, deps.userId])
    for (const requested of rows) {
        if (!requestedIds.has(requested.id)) {
            continue
        }

        const scopeId = findScopeId(requested)
        if (scopeId) {
            resolvedIds.set(requested.id, scopeId)
            continue
        }

        if (
            requested.type !== 'annotation' ||
            !requested.user_id ||
            !noteUserIds.has(requested.user_id)
        ) {
            continue
        }

        const [privateAnnotationId] =
            await deps.storage.sharing.listPrivateAnnotationIds([requested.id])
        if (privateAnnotationId && requested.user_id !== deps.userId) {
            continue
        }

        if (
            await isAnnotationAttachedToSharedScope({
                deps,
                annotationId: requested.id,
                isInSharedScope: (row) => findScopeId(row) != null,
            })
        ) {
            resolvedIds.set(requested.id, requested.id)
        }
    }

    return resolvedIds
}

async function resolveContentIdWithinSharedScope(
    params: SharedContentScope & {
        requestedContentId: string
    },
): Promise<string> {
    const { requestedContentId, ...scope } = params
    const resolvedIds = await resolveContentIdsWithinSharedScope({
        ...scope,
        requestedContentIds: [requestedContentId],
    })
    const resolvedId = resolvedIds.get(requestedContentId)
    if (!resolvedId) {
        throw new Error(OUTSIDE_SHARED_SCOPE_ERROR)
    }

    return resolvedId
}

async function listEffectiveWriterGrants(params: {
    deps: GetContentReferencesContext
    sharedResource: SharedResourceRow
}): Promise<SharedGrantRow[]> {
    if (params.sharedResource.access_mode === 'public_link_contribute') {
        return params.deps.storage.sharing.listActiveGrantsForResource(
            params.sharedResource.id,
        )
    }

    return params.deps.storage.sharing.listActiveWriterGrantsForResource(
        params.sharedResource.id,
    )
}

async function addPublicUserProfiles(
    references: ContentReferences,
    deps: GetContentReferencesContext,
): Promise<GetContentReferencesOutput> {
    const userIds = Array.from(
        new Set(
            references.contentEntities
                .map((entity) =>
                    typeof entity.user_id === 'string' ? entity.user_id : null,
                )
                .filter((id): id is string => id != null),
        ),
    )

    return {
        ...references,
        userProfiles:
            await deps.storage.user.getPublicUserProfilesByIds(userIds),
    }
}

async function resolveReadContext(params: {
    input: GetContentReferencesInput
    deps: GetContentReferencesContext
}): Promise<{
    userId: string
    noteUserIds: string[]
    contentId: string
    rootContentEntityId: string
    isPublicShared: boolean
    sharedNoteSource?: ContentReferenceSharedNoteSource
}> {
    const sharedResourceId = params.input.sharedResourceId?.trim()
    const publicToken = params.input.publicToken?.trim()
    const publicNoteId = params.input.publicNoteId?.trim()
    if (publicNoteId) {
        const publicNote =
            await params.deps.storage.sharing.getPublicAnnotationById(
                publicNoteId,
            )
        if (!publicNote) {
            throw new Error('Public note not found')
        }

        return {
            userId: publicNote.owner_user_id,
            noteUserIds: [publicNote.owner_user_id],
            contentId: await resolveContentIdWithinSharedScope({
                deps: params.deps,
                requestedContentId: params.input.contentId,
                rootContentEntityId: publicNote.id,
                ownerUserId: publicNote.owner_user_id,
                noteUserIds: [publicNote.owner_user_id],
            }),
            rootContentEntityId: publicNote.id,
            isPublicShared: true,
        }
    }

    if (!publicToken) {
        if (sharedResourceId) {
            const sharedResource =
                await params.deps.storage.sharing.getSharedResourceById(
                    sharedResourceId,
                )
            if (
                !sharedResource ||
                sharedResource.resource_type !== 'library_entry' ||
                typeof sharedResource.resource_id !== 'string'
            ) {
                throw new Error('Shared note source not found')
            }

            const isOwner = sharedResource.owner_user_id === params.deps.userId
            const activeGrant =
                !params.deps.userId || isOwner
                    ? null
                    : await params.deps.storage.sharing.getActiveGrant({
                          sharedResourceId,
                          granteeUserId: params.deps.userId,
                      })
            if (
                !isOwner &&
                !activeGrant &&
                !isPublicSharedResourceAccessMode(sharedResource.access_mode)
            ) {
                throw new Error('Shared note source not found')
            }

            const writerGrants = await listEffectiveWriterGrants({
                deps: params.deps,
                sharedResource,
            })
            const noteUserIds = [
                ...new Set([
                    sharedResource.owner_user_id,
                    ...writerGrants.map((grant) => grant.grantee_user_id),
                ]),
            ]

            return {
                userId: sharedResource.owner_user_id,
                noteUserIds,
                contentId: await resolveContentIdWithinSharedScope({
                    deps: params.deps,
                    requestedContentId: params.input.contentId,
                    rootContentEntityId: sharedResource.resource_id,
                    ownerUserId: sharedResource.owner_user_id,
                    noteUserIds,
                }),
                rootContentEntityId: sharedResource.resource_id,
                isPublicShared: true,
                sharedNoteSource: await buildSharedNoteSourceForContext({
                    deps: params.deps,
                    sharedResource,
                    currentUserGrant: activeGrant,
                }),
            }
        }

        if (!params.deps.userId) {
            throw new Error('User ID is required')
        }

        return {
            userId: params.deps.userId,
            noteUserIds: [params.deps.userId],
            contentId: params.input.contentId,
            rootContentEntityId: params.input.contentId,
            isPublicShared: false,
        }
    }

    const sharedAccess =
        await params.deps.sharingAccessWorkflow.resolvePublicSharedAccessContext(
            {
                deps: params.deps,
                publicToken,
            },
        )
    if (sharedAccess.resourceType !== 'library_entry') {
        throw new Error('Public token is not valid for reference access')
    }
    if (
        sharedResourceId &&
        sharedResourceId !== sharedAccess.sharedResourceId
    ) {
        throw new Error('Requested content is outside the shared scope')
    }
    const sharedResource =
        await params.deps.storage.sharing.getSharedResourceById(
            sharedAccess.sharedResourceId,
        )
    if (
        !sharedResource ||
        sharedResource.resource_type !== 'library_entry' ||
        typeof sharedResource.resource_id !== 'string'
    ) {
        throw new Error('Shared note source not found')
    }
    const isOwner =
        params.deps.userId != null &&
        sharedResource.owner_user_id === params.deps.userId
    const activeGrant =
        params.deps.userId != null && !isOwner
            ? await params.deps.storage.sharing.getActiveGrant({
                  sharedResourceId: sharedAccess.sharedResourceId,
                  granteeUserId: params.deps.userId,
              })
            : null
    const writerGrants = await listEffectiveWriterGrants({
        deps: params.deps,
        sharedResource,
    })
    const noteUserIds = [
        ...new Set([
            sharedAccess.ownerUserId,
            ...writerGrants.map((grant) => grant.grantee_user_id),
        ]),
    ]

    return {
        userId: sharedAccess.ownerUserId,
        noteUserIds,
        contentId: await resolveContentIdWithinSharedScope({
            deps: params.deps,
            requestedContentId: params.input.contentId,
            rootContentEntityId: sharedAccess.rootContentEntityId,
            ownerUserId: sharedAccess.ownerUserId,
            noteUserIds,
        }),
        rootContentEntityId: sharedAccess.rootContentEntityId,
        isPublicShared: true,
        sharedNoteSource: await buildSharedNoteSourceForContext({
            deps: params.deps,
            sharedResource,
            currentUserGrant: activeGrant,
        }),
    }
}

async function buildSharedNoteSourceForContext(params: {
    deps: GetContentReferencesContext
    sharedResource: SharedResourceRow
    currentUserGrant?: SharedGrantRow | null
}): Promise<ContentReferenceSharedNoteSource | undefined> {
    if (
        params.sharedResource.resource_type !== 'library_entry' &&
        params.sharedResource.resource_type !== 'view' &&
        params.sharedResource.resource_type !== 'search_scope'
    ) {
        return undefined
    }

    const currentUserId = params.deps.userId ?? null
    const isOwner =
        currentUserId != null &&
        params.sharedResource.owner_user_id === currentUserId
    const currentUserRole = isOwner
        ? 'writer'
        : getEffectiveSharedResourceGrantRole({
              accessMode: params.sharedResource.access_mode,
              grantRole: params.currentUserGrant?.role ?? 'viewer',
          })
    const currentUserGrantCreatedAt = isOwner
        ? params.sharedResource.created_at
        : (params.currentUserGrant?.created_at ??
          params.sharedResource.created_at)
    const writerGrants = await listEffectiveWriterGrants({
        deps: params.deps,
        sharedResource: params.sharedResource,
    })
    const userIds = [
        ...new Set([
            params.sharedResource.owner_user_id,
            ...(currentUserId != null ? [currentUserId] : []),
            ...writerGrants.map((grant) => grant.grantee_user_id),
        ]),
    ]
    const profiles =
        await params.deps.storage.user.getPublicUserProfilesByIds(userIds)
    const profilesByUserId = new Map(
        profiles.map((profile) => [profile.userId, profile]),
    )
    const ownerProfile =
        profilesByUserId.get(params.sharedResource.owner_user_id) ?? null
    const currentUserProfile =
        currentUserId != null
            ? (profilesByUserId.get(currentUserId) ?? null)
            : null
    const currentUserGrantParticipant =
        currentUserId != null &&
        !isOwner &&
        !writerGrants.some((grant) => grant.grantee_user_id === currentUserId)
            ? [
                  {
                      userId: currentUserId,
                      role: currentUserRole,
                      name: currentUserProfile?.name ?? null,
                      profile: currentUserProfile,
                  },
              ]
            : []

    return {
        sharedResourceId: params.sharedResource.id,
        ownerUserId: params.sharedResource.owner_user_id,
        resourceType: params.sharedResource.resource_type,
        resourceId: params.sharedResource.resource_id,
        viewId: params.sharedResource.view_id,
        externalId: params.sharedResource.external_id,
        accessMode: params.sharedResource.access_mode,
        title: params.sharedResource.title,
        description: params.sharedResource.description,
        metadata: params.sharedResource.metadata,
        createdAt: params.sharedResource.created_at,
        updatedAt: params.sharedResource.updated_at,
        currentUserRole,
        currentUserGrantCreatedAt,
        participants: [
            {
                userId: params.sharedResource.owner_user_id,
                role: 'owner',
                name: ownerProfile?.name ?? null,
                profile: ownerProfile,
            },
            ...currentUserGrantParticipant,
            ...writerGrants
                .filter(
                    (grant) =>
                        grant.grantee_user_id !==
                        params.sharedResource.owner_user_id,
                )
                .map((grant) => {
                    const profile =
                        profilesByUserId.get(grant.grantee_user_id) ?? null
                    return {
                        userId: grant.grantee_user_id,
                        role: getEffectiveSharedResourceGrantRole({
                            accessMode: params.sharedResource.access_mode,
                            grantRole: grant.role,
                        }),
                        name: profile?.name ?? null,
                        profile,
                    }
                }),
        ],
    }
}

function mergeContentReferences(
    referencesList: ContentReferences[],
): ContentReferences {
    const contentEntitiesById = new Map<
        string,
        ContentReferences['contentEntities'][number]
    >()
    const tagEntitiesById = new Map<
        string,
        ContentReferences['tagEntities'][number]
    >()
    const sharedNoteSourcesById = new Map<
        string,
        NonNullable<ContentReferences['sharedNoteSources']>[number]
    >()
    const rootReferenceIds = new Set<string>()
    const relationshipCountsByContentEntityId: NonNullable<
        ContentReferences['relationshipCountsByContentEntityId']
    > = {}
    const referencesByContentEntityId: NonNullable<
        ContentReferences['referencesByContentEntityId']
    > = {}

    for (const references of referencesList) {
        for (const entity of references.contentEntities) {
            contentEntitiesById.set(entity.id, entity)
        }
        for (const tag of references.tagEntities) {
            tagEntitiesById.set(tag.id, tag)
        }
        for (const source of references.sharedNoteSources ?? []) {
            sharedNoteSourcesById.set(source.sharedResourceId, source)
        }
        for (const rootReferenceId of references.rootReferenceIds ?? []) {
            rootReferenceIds.add(rootReferenceId)
        }
        Object.assign(
            relationshipCountsByContentEntityId,
            references.relationshipCountsByContentEntityId,
        )
        for (const [contentEntityId, contentReferences] of Object.entries(
            references.referencesByContentEntityId ?? {},
        )) {
            referencesByContentEntityId[contentEntityId] = contentReferences
        }
    }

    return {
        contentEntities: [...contentEntitiesById.values()],
        tagEntities: [...tagEntitiesById.values()],
        ...(sharedNoteSourcesById.size > 0
            ? { sharedNoteSources: [...sharedNoteSourcesById.values()] }
            : {}),
        ...(rootReferenceIds.size > 0
            ? { rootReferenceIds: [...rootReferenceIds] }
            : {}),
        ...(Object.keys(relationshipCountsByContentEntityId).length > 0
            ? { relationshipCountsByContentEntityId }
            : {}),
        ...(Object.keys(referencesByContentEntityId).length > 0
            ? { referencesByContentEntityId }
            : {}),
    }
}

function appendSharedNoteSource(
    references: ContentReferences,
    sharedNoteSource?: ContentReferenceSharedNoteSource,
): ContentReferences {
    if (!sharedNoteSource) {
        return references
    }

    const sharedNoteSources = [
        ...new Map(
            [...(references.sharedNoteSources ?? []), sharedNoteSource].map(
                (source) => [source.sharedResourceId, source],
            ),
        ).values(),
    ]

    return {
        ...references,
        sharedNoteSources,
    }
}

type SharedNoteTarget = {
    userId: string
    contentId: string
}

async function loadContentEntityLookupRow(params: {
    contentIds: string[]
    deps: GetContentReferencesContext
}): Promise<ContentEntityLookupRow | null> {
    const contentIds = [
        ...new Set(params.contentIds.filter((id) => id.length > 0)),
    ]
    if (contentIds.length === 0) {
        return null
    }

    const rows =
        await params.deps.storage.pageInteractions.listContentEntityLookupRows(
            contentIds,
        )
    return (
        contentIds
            .map((contentId) => rows.find((row) => row.id === contentId))
            .find((row) => row != null) ?? null
    )
}

async function resolveSharedDeterministicNoteTargets(params: {
    context: Awaited<ReturnType<typeof resolveReadContext>>
    deps: GetContentReferencesContext
}): Promise<SharedNoteTarget[] | null> {
    const rootEntity = await loadContentEntityLookupRow({
        contentIds: [
            params.context.contentId,
            params.context.rootContentEntityId,
        ],
        deps: params.deps,
    })
    if (
        !rootEntity ||
        !isDeterministicUserOwnedContentType(rootEntity.type) ||
        typeof rootEntity.external_id !== 'string' ||
        rootEntity.external_id.length === 0
    ) {
        return null
    }

    const targetsByKey = new Map<string, SharedNoteTarget>()
    const addTarget = (target: SharedNoteTarget) => {
        targetsByKey.set(`${target.userId}:${target.contentId}`, target)
    }

    addTarget({
        userId: rootEntity.user_id ?? params.context.userId,
        contentId: rootEntity.id,
    })

    const noteUserIds = [
        ...new Set([
            ...params.context.noteUserIds,
            ...(params.deps.userId ? [params.deps.userId] : []),
        ]),
    ]

    for (const userId of noteUserIds) {
        addTarget({
            userId,
            contentId: await mapUserOwnedContentIdDeterministic({
                userId,
                type: rootEntity.type,
                externalId: rootEntity.external_id,
            }),
        })
    }

    return [...targetsByKey.values()]
}

function getEntityLookupIds(
    entity: ContentReferences['contentEntities'][number],
): string[] {
    return entity.id.length > 0 ? [entity.id] : []
}

function annotationIsHiddenFromRequester(
    entity: ContentReferences['contentEntities'][number],
    requesterUserId: string | null | undefined,
): entity is AnnotationEntity {
    return (
        entity.type === 'annotation' &&
        entity.private === true &&
        entity.user_id !== requesterUserId
    )
}

function filterPrivateSharedNotes(
    references: ContentReferences,
    requesterUserId: string | null | undefined,
): ContentReferences {
    const hiddenAnnotationIds = new Set<string>()
    const visibleAnnotationIds = new Set<string>()

    for (const entity of references.contentEntities) {
        if (entity.type !== 'annotation') {
            continue
        }

        const targetSet = annotationIsHiddenFromRequester(
            entity,
            requesterUserId,
        )
            ? hiddenAnnotationIds
            : visibleAnnotationIds

        for (const id of getEntityLookupIds(entity)) {
            targetSet.add(id)
        }
    }

    if (hiddenAnnotationIds.size === 0) {
        return references
    }

    const hiddenReferencedIds = new Set<string>()
    const visibleReferencedIds = new Set<string>()
    const referencesByContentEntityId =
        references.referencesByContentEntityId ?? {}

    for (const [contentEntityId, contentReferences] of Object.entries(
        referencesByContentEntityId,
    )) {
        if (hiddenAnnotationIds.has(contentEntityId)) {
            for (const referenceId of getContentEntityReferenceIds(
                contentReferences.contentEntityIds,
            )) {
                hiddenReferencedIds.add(referenceId)
            }
            continue
        }

        if (visibleAnnotationIds.has(contentEntityId)) {
            for (const referenceId of getContentEntityReferenceIds(
                contentReferences.contentEntityIds,
            )) {
                visibleReferencedIds.add(referenceId)
            }
        }
    }

    const hiddenOnlyReferencedIds = new Set(
        [...hiddenReferencedIds].filter(
            (referenceId) => !visibleReferencedIds.has(referenceId),
        ),
    )
    const retainedContentEntities = references.contentEntities.filter(
        (entity) => {
            const lookupIds = getEntityLookupIds(entity)
            if (lookupIds.some((id) => hiddenAnnotationIds.has(id))) {
                return false
            }

            return !lookupIds.some((id) => hiddenOnlyReferencedIds.has(id))
        },
    )

    const nextReferencesByContentEntityId: NonNullable<
        ContentReferences['referencesByContentEntityId']
    > = {}
    for (const [contentEntityId, contentReferences] of Object.entries(
        referencesByContentEntityId,
    )) {
        if (hiddenAnnotationIds.has(contentEntityId)) {
            continue
        }

        nextReferencesByContentEntityId[contentEntityId] = {
            contentEntityIds: filterContentEntityReferences(
                contentReferences.contentEntityIds,
                (reference) =>
                    !hiddenAnnotationIds.has(reference.id) &&
                    !hiddenOnlyReferencedIds.has(reference.id),
            ),
            tagIds: contentReferences.tagIds,
        }
    }

    const retainedTagIds = new Set(
        retainedContentEntities.flatMap((entity) =>
            Array.isArray(entity.tag_ids) ? entity.tag_ids : [],
        ),
    )
    for (const referencesForEntity of Object.values(
        nextReferencesByContentEntityId,
    )) {
        for (const tagId of referencesForEntity.tagIds) {
            retainedTagIds.add(tagId)
        }
    }

    const retainedRelationshipCounts = Object.fromEntries(
        Object.entries(
            references.relationshipCountsByContentEntityId ?? {},
        ).filter(
            ([contentEntityId]) => !hiddenAnnotationIds.has(contentEntityId),
        ),
    )
    const {
        contentEntities: _contentEntities,
        tagEntities: _tagEntities,
        referencesByContentEntityId: _referencesByContentEntityId,
        relationshipCountsByContentEntityId:
            _relationshipCountsByContentEntityId,
        rootReferenceIds: _rootReferenceIds,
        ...retainedMetadata
    } = references

    return {
        ...retainedMetadata,
        contentEntities: retainedContentEntities,
        tagEntities: references.tagEntities.filter((tag) =>
            retainedTagIds.has(tag.id),
        ),
        rootReferenceIds: references.rootReferenceIds?.filter(
            (id) => !hiddenAnnotationIds.has(id),
        ),
        ...(Object.keys(retainedRelationshipCounts).length > 0
            ? {
                  relationshipCountsByContentEntityId:
                      retainedRelationshipCounts,
              }
            : {}),
        ...(Object.keys(nextReferencesByContentEntityId).length > 0
            ? { referencesByContentEntityId: nextReferencesByContentEntityId }
            : {}),
    }
}

export async function getReferencesForContentId(
    input: GetContentReferencesInput,
    deps: GetContentReferencesContext,
): Promise<GetContentReferencesOutput> {
    if (input.mode === 'annotation-relationships') {
        const context = await resolveReadContext({ input, deps })
        const relationshipsByAnnotationId =
            await deps.storage.pageInteractions.getAnnotationRelationshipsForContentIds(
                {
                    requesterUserId: deps.userId ?? null,
                    annotationIds: [context.contentId],
                },
            )
        const references = relationshipsByAnnotationId[context.contentId] ?? {
            contentEntities: [],
            tagEntities: [],
            referencesByContentEntityId: {
                [context.contentId]: {
                    contentEntityIds: [],
                    tagIds: [],
                },
            },
        }

        return addPublicUserProfiles(
            appendSharedNoteSource(references, context.sharedNoteSource),
            deps,
        )
    }

    const context = await resolveReadContext({ input, deps })
    let references: ContentReferences
    if (context.isPublicShared) {
        const deterministicTargets =
            await resolveSharedDeterministicNoteTargets({ context, deps })
        const targets =
            deterministicTargets ??
            context.noteUserIds.map((noteUserId) => ({
                userId: noteUserId,
                contentId: context.contentId,
            }))

        references = mergeContentReferences(
            await Promise.all(
                targets.map((target) =>
                    deps.storage.pageInteractions.getReferencesForUserLibraryEntry(
                        target.userId,
                        target.contentId,
                    ),
                ),
            ),
        )
    } else {
        references =
            await deps.storage.pageInteractions.getReferencesForUserLibraryEntry(
                context.userId,
                context.rootContentEntityId,
            )
    }

    const visibleReferences = context.isPublicShared
        ? filterPrivateSharedNotes(references, deps.userId)
        : references
    const referencesWithSharedSource = appendSharedNoteSource(
        visibleReferences,
        context.sharedNoteSource,
    )

    return context.isPublicShared
        ? addPublicUserProfiles(referencesWithSharedSource, deps)
        : referencesWithSharedSource
}

export async function getReferencedContentForContentId(
    input: GetContentReferencesInput,
    deps: GetContentReferencesContext,
): Promise<GetContentReferencesOutput> {
    const context = await resolveReadContext({ input, deps })
    const references =
        await deps.storage.pageInteractions.getReferencedContentForUserLibraryEntry(
            context.userId,
            context.contentId,
        )
    if (!context.isPublicShared) {
        return references
    }

    const visibleReferences = filterPrivateSharedNotes(references, deps.userId)
    if (context.contentId === context.rootContentEntityId) {
        return addPublicUserProfiles(visibleReferences, deps)
    }

    const resolvedIds = await resolveContentIdsWithinSharedScope({
        deps,
        requestedContentIds: visibleReferences.contentEntities.map(
            (entity) => entity.id,
        ),
        rootContentEntityId: context.rootContentEntityId,
        ownerUserId: context.userId,
        noteUserIds: context.noteUserIds,
    })
    // An equivalent ID can resolve to a different entity in the share.
    const contentEntities = visibleReferences.contentEntities.filter(
        (entity) => resolvedIds.get(entity.id) === entity.id,
    )
    const tagIds = new Set(
        contentEntities.flatMap((entity) =>
            Array.isArray(entity.tag_ids) ? entity.tag_ids : [],
        ),
    )
    return addPublicUserProfiles(
        {
            contentEntities,
            tagEntities: visibleReferences.tagEntities.filter((tag) =>
                tagIds.has(tag.id),
            ),
        },
        deps,
    )
}

export class GetContentReferencesLogic {
    constructor(private readonly deps: GetContentReferencesDeps) {}

    getReferences({
        input,
        userId,
    }: {
        input: GetContentReferencesInput
        userId: string | null
    }) {
        return getReferencesForContentId(input, { ...this.deps, userId })
    }

    getReferencedContent({
        input,
        userId,
    }: {
        input: GetContentReferencesInput
        userId: string | null
    }) {
        return getReferencedContentForContentId(input, { ...this.deps, userId })
    }
}
