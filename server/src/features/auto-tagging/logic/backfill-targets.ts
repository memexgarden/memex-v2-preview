import type { AutoTaggingBackfillTarget } from '@app/common/features/auto-tagging/types'
import { mapUserLibraryIdDeterministic } from '@app/common/features/page-interactions/id-policy'
import type { FolderMember } from '@app/common/features/tag-picker/types'
import type {
    AutoTaggingBackfillCandidate,
    AutoTaggingBackfillRow,
    AutoTaggingStorage,
} from '../storage'
import {
    resolveViewExpressionQueries,
    type QdrantLexicalReader,
} from '../../../utils/qdrant-keyword-match'

type ResourceBackfillTarget = Extract<
    AutoTaggingBackfillTarget,
    { type: 'resources' }
>

function normalizeIds(ids: readonly string[]): string[] {
    return [
        ...new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0)),
    ]
}

function isFolderMember(value: unknown): value is FolderMember {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false
    }
    const record = value as Record<string, unknown>
    return (
        typeof record.id === 'string' &&
        (record.type === 'folder' ||
            record.type === 'tag' ||
            record.type === 'view')
    )
}

async function resolveResourceBackfillTarget(params: {
    storage: AutoTaggingStorage
    userId: string
    target: ResourceBackfillTarget
}): Promise<ResourceBackfillTarget> {
    const tagIds = new Set(normalizeIds(params.target.tag_ids ?? []))
    const viewIds = new Set(normalizeIds(params.target.view_ids ?? []))
    const visitedFolderIds = new Set<string>()
    const pendingFolderIds = normalizeIds(params.target.folder_ids ?? [])

    while (pendingFolderIds.length > 0) {
        const nextFolderIds = normalizeIds(
            pendingFolderIds.splice(0, 500),
        ).filter((folderId) => !visitedFolderIds.has(folderId))
        if (nextFolderIds.length === 0) {
            continue
        }
        nextFolderIds.forEach((folderId) => visitedFolderIds.add(folderId))

        const rows = await params.storage.listBackfillFolderRows(nextFolderIds)
        for (const row of rows) {
            if (row.userId !== params.userId && row.userId !== null) {
                continue
            }
            for (const member of row.members) {
                if (!isFolderMember(member)) {
                    continue
                }
                if (member.type === 'folder') {
                    if (!visitedFolderIds.has(member.id)) {
                        pendingFolderIds.push(member.id)
                    }
                } else if (member.type === 'tag') {
                    tagIds.add(member.id)
                } else if (member.type === 'view') {
                    viewIds.add(member.id)
                }
            }
        }
    }

    return {
        type: 'resources',
        include_library: params.target.include_library === true,
        tag_ids: [...tagIds],
        view_ids: [...viewIds],
    }
}

export async function resolveBackfillTarget(params: {
    storage: AutoTaggingStorage
    userId: string
    target: AutoTaggingBackfillTarget
}): Promise<AutoTaggingBackfillTarget> {
    if (params.target.type === 'view') {
        return {
            type: 'resources',
            view_ids: normalizeIds([params.target.view_id]),
        }
    }
    if (
        params.target.type === 'library' ||
        params.target.type === 'content_entities'
    ) {
        return params.target
    }
    if (params.target.type === 'resources') {
        return resolveResourceBackfillTarget({
            storage: params.storage,
            userId: params.userId,
            target: params.target,
        })
    }
    throw new Error('Invalid auto-tagging backfill target type')
}

async function canReadView(params: {
    storage: AutoTaggingStorage
    userId: string
    viewId: string
    viewOwnerId: string
}): Promise<boolean> {
    if (params.viewOwnerId === params.userId) {
        return true
    }
    const sharedResourceId = await params.storage.getSharedViewResourceId(
        params.viewId,
    )
    return sharedResourceId
        ? params.storage.hasActiveSharedViewGrant({
              userId: params.userId,
              sharedResourceId,
          })
        : false
}

async function listViewTargetContentEntityIds(params: {
    storage: AutoTaggingStorage
    userId: string
    viewIds: string[]
    universeContentEntityIds: string[]
    qdrant?: QdrantLexicalReader
}): Promise<string[]> {
    const viewIds = normalizeIds(params.viewIds)
    if (viewIds.length === 0 || params.universeContentEntityIds.length === 0) {
        return []
    }
    const contentEntityIds: string[] = []
    for (const viewId of viewIds) {
        const view = await params.storage.getBackfillView(viewId)
        if (
            !view ||
            !view.expression ||
            !(await canReadView({
                storage: params.storage,
                userId: params.userId,
                viewId,
                viewOwnerId: view.userId,
            }))
        ) {
            continue
        }
        const resolvedExpression = await resolveViewExpressionQueries({
            expression: view.expression,
            filter: {
                must: [{ key: 'user_ids', match: { value: params.userId } }],
            },
            qdrant: params.qdrant,
        })
        contentEntityIds.push(
            ...(await params.storage.listViewExpressionContentEntityIds({
                expression: resolvedExpression,
                viewOwnerId: view.userId,
                tagUserIds: normalizeIds([view.userId, params.userId]),
                universeContentEntityIds: params.universeContentEntityIds,
            })),
        )
    }
    return normalizeIds(contentEntityIds)
}

async function listResourceTargetContentEntityIds(params: {
    storage: AutoTaggingStorage
    userId: string
    target: ResourceBackfillTarget
    qdrant?: QdrantLexicalReader
}): Promise<string[]> {
    const viewIds = normalizeIds(params.target.view_ids ?? [])
    const universeContentEntityIds =
        viewIds.length > 0
            ? normalizeIds(
                  await params.storage.listUserLibraryContentEntityIds(
                      params.userId,
                  ),
              )
            : []
    const [tagContentEntityIds, viewContentEntityIds] = await Promise.all([
        params.storage.listTagTargetContentEntityIds({
            userId: params.userId,
            tagIds: params.target.tag_ids ?? [],
        }),
        listViewTargetContentEntityIds({
            storage: params.storage,
            userId: params.userId,
            viewIds,
            universeContentEntityIds,
            qdrant: params.qdrant,
        }),
    ])

    return normalizeIds([...tagContentEntityIds, ...viewContentEntityIds])
}

async function mapBackfillRowsToCandidates(params: {
    userId: string
    rows: AutoTaggingBackfillRow[]
}): Promise<AutoTaggingBackfillCandidate[]> {
    const candidates = await Promise.all(
        params.rows.flatMap((row) => {
            // Selector entities describe a target set. They are not taggable
            // content and must not enter the backfill queue.
            if (row.contentType === 'selector') {
                return []
            }

            return [
                (async (): Promise<AutoTaggingBackfillCandidate> => ({
                    userLibraryId:
                        row.userLibraryId ??
                        (await mapUserLibraryIdDeterministic({
                            userId: params.userId,
                            contentId: row.contentEntityId,
                        })),
                    contentEntityId: row.contentEntityId,
                    contentType: row.contentType,
                    contentTitle: row.contentTitle,
                }))(),
            ]
        }),
    )

    return [
        ...new Map(
            candidates.map((candidate) => [
                candidate.contentEntityId,
                candidate,
            ]),
        ).values(),
    ]
}

export async function listBackfillCandidates(params: {
    storage: AutoTaggingStorage
    userId: string
    requestedTarget: AutoTaggingBackfillTarget
    resolvedTarget: AutoTaggingBackfillTarget
    qdrant?: QdrantLexicalReader
}): Promise<AutoTaggingBackfillCandidate[]> {
    if (params.requestedTarget.type === 'library') {
        return mapBackfillRowsToCandidates({
            userId: params.userId,
            rows: await params.storage.listSavedBackfillRows({
                userId: params.userId,
            }),
        })
    }
    if (params.resolvedTarget.type === 'content_entities') {
        return mapBackfillRowsToCandidates({
            userId: params.userId,
            rows: await params.storage.listContentEntityBackfillRows({
                userId: params.userId,
                contentEntityIds: normalizeIds(
                    params.resolvedTarget.content_entity_ids,
                ),
            }),
        })
    }
    if (params.resolvedTarget.type === 'resources') {
        const resourceContentEntityIds =
            await listResourceTargetContentEntityIds({
                storage: params.storage,
                userId: params.userId,
                target: params.resolvedTarget,
                qdrant: params.qdrant,
            })
        const contentEntityIds = params.resolvedTarget.include_library
            ? [
                  ...(await params.storage.listUserLibraryContentEntityIds(
                      params.userId,
                  )),
                  ...resourceContentEntityIds,
              ]
            : resourceContentEntityIds
        return mapBackfillRowsToCandidates({
            userId: params.userId,
            rows: await params.storage.listContentEntityBackfillRows({
                userId: params.userId,
                contentEntityIds,
            }),
        })
    }
    throw new Error('Invalid resolved auto-tagging backfill target type')
}
