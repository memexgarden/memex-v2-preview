import type {
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { LibraryResourceSnapshot } from '@app/common/features/library-resources/types'
import { getSpecialTagTypeFromTag } from '@app/common/features/page-interactions/types'
import type { ViewListItem } from '@app/common/features/views/types'
import { collectPositiveViewExpressionTagIds } from '@app/common/features/views/types'
import type {
    TagPickerLogicState,
    TagPickerLogicProps,
    TagPickerLogicDependencies,
    TagPickerTreeNode,
    TagPickerTagEntity,
} from './tag-picker-logic'

export const TAG_PICKER_RECENT_TAG_LIMIT = 50

const NAMED_ENTITIES_FOLDER_NAMES = new Set([
    'associated named entities',
    'associated named entitites',
])

/** What the tag picker renders from: its state and inputs, and the global, tags and views state. */
export interface TagPickerRenderSnapshot {
    state: TagPickerLogicState
    props: TagPickerLogicProps
    globalState: Pick<
        TagPickerLogicDependencies['globalLogic']['state'],
        'currentContentEntity' | 'contentEntities'
    > & {
        /** Only the id: the render subscribes to it alone. */
        user: { id?: string | null } | null
    }
    tags: Pick<
        TagPickerLogicDependencies['globalLogic']['plugins']['tags']['state'],
        'tagEntities' | 'tagFolders'
    >
    views: Pick<
        TagPickerLogicDependencies['globalLogic']['plugins']['views']['state'],
        'views'
    >
}

export type TagPickerLibrarySnapshot = Pick<TagPickerRenderSnapshot, 'tags'> & {
    props: Pick<
        TagPickerLogicProps,
        | 'libraryResources'
        | 'tagEntities'
        | 'selectedTagIds'
        | 'canUseNamedEntities'
    >
    state?: Pick<TagPickerLogicState, 'serverTagIds' | 'serverTagsLoadState'>
}

type RenderGlobalState = TagPickerLogicDependencies['globalLogic']['state']
type RenderContentEntities = RenderGlobalState['contentEntities']

const NO_CONTENT_ENTITIES: RenderContentEntities = {}

/**
 * The cache entries of the content the picker tags, for the render snapshot.
 * Render reads only these entries of the tracked global state, so a write to
 * another cache entry does not render the picker again. Without content ids
 * it does not read the cache at all.
 */
export function pickShownContentEntities(
    globalState: Pick<RenderGlobalState, 'contentEntities'>,
    contentIds: readonly string[] | undefined,
): RenderContentEntities {
    if (!contentIds?.length) {
        return NO_CONTENT_ENTITIES
    }
    const shown: RenderContentEntities = {}
    for (const id of contentIds) {
        const entity = globalState.contentEntities?.[id]
        if (entity != null) {
            shown[id] = entity
        }
    }
    return shown
}

export function shouldEnableListModeToggle(
    snapshot: TagPickerRenderSnapshot,
): boolean {
    return (
        snapshot.props.forcedListMode != null ||
        snapshot.props.showListModeToggle === true ||
        isAddToContentContext(snapshot)
    )
}

export function getVisibleLastUsedNodes(
    snapshot: TagPickerRenderSnapshot,
): TagPickerTreeNode[] {
    const query = snapshot.state.query.trim().toLowerCase()
    const tagEntities = getAvailableTagEntities(snapshot)
    const rootFolderId = getRootFolderId(snapshot)
    const orderedRecentTagIds =
        snapshot.state.frozenListOrder?.recentTagIds ??
        snapshot.state.recentTagIds
    const recentRank = new Map(
        orderedRecentTagIds.map((tagId, index) => [tagId, index]),
    )

    const allTags = Object.values(tagEntities)
        .filter((tag) => isSelectableTagEntity(tag))
        .sort((a, b) => b.created_at - a.created_at)
    const usesServerTagIds =
        snapshot.state.serverTagIds != null &&
        snapshot.props.libraryResources == null &&
        snapshot.props.tagEntities == null
    const serverTags = usesServerTagIds
        ? (snapshot.state.serverTagIds ?? [])
              .map((tagId) => tagEntities[tagId])
              .filter(
                  (tag): tag is TagPickerTagEntity =>
                      tag != null && isSelectableTagEntity(tag),
              )
        : []
    const recentTags = orderedRecentTagIds
        .map((tagId) => tagEntities[tagId])
        .filter(
            (tag): tag is TagPickerTagEntity =>
                tag != null && isSelectableTagEntity(tag),
        )
    const recentTagIdSet = new Set(recentTags.map((tag) => tag.id))
    const lastUsedTags = usesServerTagIds
        ? [
              ...recentTags,
              ...serverTags.filter((tag) => !recentTagIdSet.has(tag.id)),
          ]
        : recentTags.length >= TAG_PICKER_RECENT_TAG_LIMIT
          ? recentTags
          : [
                ...recentTags,
                ...allTags.filter((tag) => !recentTagIdSet.has(tag.id)),
            ].slice(0, TAG_PICKER_RECENT_TAG_LIMIT)
    const pinnedSelectedTags = getPinnedSelectedTags(tagEntities, snapshot)
    const pinnedSelectedTagIds = new Set(
        pinnedSelectedTags.map((tag) => tag.id),
    )

    let sortedTags: TagPickerTagEntity[]
    if (!query) {
        sortedTags = [
            ...pinnedSelectedTags,
            ...lastUsedTags.filter((tag) => !pinnedSelectedTagIds.has(tag.id)),
        ]
    } else if (
        usesServerTagIds &&
        snapshot.state.serverTagsLoadState !== 'running'
    ) {
        const matchingRecent = recentTags
            .filter((tag) => tag.name.toLowerCase().includes(query))
            .sort(
                (a, b) =>
                    (recentRank.get(a.id) ?? Infinity) -
                    (recentRank.get(b.id) ?? Infinity),
            )
        const matchingRecentIds = new Set(matchingRecent.map((tag) => tag.id))
        const matchingServer = serverTags.filter(
            (tag) =>
                !matchingRecentIds.has(tag.id) &&
                tag.name.toLowerCase().includes(query),
        )
        sortedTags = [...matchingRecent, ...matchingServer]
    } else {
        sortedTags = allTags
            .filter((tag) => tag.name.toLowerCase().includes(query))
            .sort((a, b) => {
                const aRank = recentRank.get(a.id)
                const bRank = recentRank.get(b.id)
                if (aRank != null || bRank != null) {
                    return (aRank ?? Infinity) - (bRank ?? Infinity)
                }
                return a.name.localeCompare(b.name)
            })
    }

    const nodes: TagPickerTreeNode[] = sortedTags.map((tag, index) => ({
        id: tag.id,
        rowId: `last-used-${tag.id}-${index}`,
        name: tag.name,
        type: 'tag' as const,
        user_id: tag.user_id,
        isExpanded: false,
        depth: 0,
        parent_id: rootFolderId,
        position: index,
    }))

    const isWaitingForServerSearch =
        usesServerTagIds && snapshot.state.serverTagsLoadState === 'running'
    const hasExactMatch =
        sortedTags.some((tag) => tag.name.toLowerCase() === query) ||
        allTags.some((tag) => tag.name.toLowerCase() === query)
    if (
        !snapshot.props.readOnly &&
        query.length > 0 &&
        !hasExactMatch &&
        !isWaitingForServerSearch
    ) {
        nodes.push({
            id: 'create-tag',
            rowId: 'create-tag',
            name: snapshot.state.query.trim(),
            type: 'create-tag',
            isExpanded: false,
            depth: 0,
            position: Infinity,
            parent_id: rootFolderId,
        })
    }

    return nodes
}

export function getAvailableViews(
    snapshot: TagPickerRenderSnapshot,
): ViewListItem[] {
    if (snapshot.props.libraryResources) {
        return snapshot.props.libraryResources.views
    }
    const cachedViews = snapshot.views?.views
    return cachedViews?.length ? cachedViews : snapshot.state.views
}

export function getAvailableTagFolders(
    snapshot: TagPickerLibrarySnapshot,
): Record<string, LibraryResourceSnapshot['tagFolders'][number]> {
    const tagFolders = getRawAvailableTagFolders(snapshot)
    const namedEntitiesFolderIds = getNamedEntitiesFolderIds(
        tagFolders,
        snapshot,
    )
    if (namedEntitiesFolderIds.size === 0) {
        return tagFolders
    }

    return Object.fromEntries(
        Object.entries(tagFolders)
            .filter(([folderId]) => !namedEntitiesFolderIds.has(folderId))
            .map(([folderId, folder]) => [
                folderId,
                {
                    ...folder,
                    members: folder.members.filter(
                        (member) => !namedEntitiesFolderIds.has(member.id),
                    ),
                },
            ]),
    )
}

export function getAvailableTagEntities(
    snapshot: TagPickerLibrarySnapshot,
): Record<string, TagPickerTagEntity> {
    const globalTagEntities =
        (snapshot.tags.tagEntities as Record<string, TagPickerTagEntity>) ?? {}
    const resourceTagEntities = snapshot.props.libraryResources?.tags.reduce<
        Record<string, TagPickerTagEntity>
    >((acc, tag) => {
        acc[tag.id] = tag
        return acc
    }, {})
    const overrideTagEntities =
        resourceTagEntities ?? snapshot.props.tagEntities
    if (overrideTagEntities == null) {
        return filterNamedEntitiesTags(
            globalTagEntities,
            getNamedEntitiesFolderIds(
                getRawAvailableTagFolders(snapshot),
                snapshot,
            ),
        )
    }

    const scopedTagEntities: Record<string, TagPickerTagEntity> = {}
    for (const tag of Object.values(overrideTagEntities)) {
        const globalTag = globalTagEntities[tag.id]
        scopedTagEntities[tag.id] = {
            ...globalTag,
            ...tag,
            user_id: tag.user_id ?? globalTag?.user_id,
        }
    }
    return filterNamedEntitiesTags(
        scopedTagEntities,
        getNamedEntitiesFolderIds(
            getRawAvailableTagFolders(snapshot),
            snapshot,
        ),
    )
}

export function isAddToContentContext(
    snapshot: TagPickerRenderSnapshot,
): boolean {
    return (
        Boolean(snapshot.props.contentIds?.length) &&
        snapshot.props.displayContext !== 'editor' &&
        snapshot.props.displayContext !== 'editorFooter'
    )
}

export function getRootFolderId(snapshot: TagPickerLibrarySnapshot): string {
    const tagFolders = getAvailableTagFolders(snapshot)
    const folders = Object.values(tagFolders)
    const rootFolder =
        folders.find(
            (f) =>
                typeof f.name === 'string' && f.name.toLowerCase() === 'root',
        ) ?? folders.find((f) => f.parent_id == null)
    return rootFolder?.id || ''
}

export function getViewTagIds(view: ViewListItem): string[] {
    return collectPositiveViewExpressionTagIds(view.scope.expression)
}

export function getViewTagEntities(
    view: ViewListItem,
    snapshot: TagPickerRenderSnapshot,
): TagEntity[] {
    return getViewTagIds(view)
        .map((tagId) => getTagEntityById(tagId, snapshot))
        .filter((tag): tag is TagEntity => tag != null)
}

export function isSpecialFolderId(folderId: string): boolean {
    void folderId
    return false
}

/** Tags on the content being tagged, so they show even when outside the current list. */
export function getPinnedSelectedTags(
    tagEntities: Record<string, TagPickerTagEntity>,
    snapshot: TagPickerRenderSnapshot,
): TagPickerTagEntity[] {
    if (!isAddToContentContext(snapshot)) {
        return []
    }
    const pinnedTagIds = snapshot.state.frozenListOrder
        ?.pinnedSelectedTagIds ?? [...getSelectedTagIds(snapshot)]
    return pinnedTagIds
        .map((tagId) => tagEntities[tagId])
        .filter(
            (tag): tag is TagPickerTagEntity =>
                tag != null && isSelectableTagEntity(tag),
        )
}

export function isSelectableTagEntity(tag: TagPickerTagEntity): boolean {
    return (
        Boolean(tag.id) &&
        tag.type !== 'folder' &&
        tag.hidden !== true &&
        getSpecialTagTypeFromTag(tag) == null
    )
}

export function getRawAvailableTagFolders(
    snapshot: TagPickerLibrarySnapshot,
): Record<string, LibraryResourceSnapshot['tagFolders'][number]> {
    const resourceFolders = snapshot.props.libraryResources?.tagFolders
    if (resourceFolders == null) {
        return snapshot.tags.tagFolders ?? {}
    }

    return resourceFolders.reduce<
        Record<string, LibraryResourceSnapshot['tagFolders'][number]>
    >((acc, folder) => {
        acc[folder.id] = folder
        return acc
    }, {})
}

export function getNamedEntitiesFolderIds(
    tagFolders: Record<string, LibraryResourceSnapshot['tagFolders'][number]>,
    snapshot: TagPickerLibrarySnapshot,
): Set<string> {
    if (snapshot.props.canUseNamedEntities === true) {
        return new Set()
    }

    return new Set(
        Object.values(tagFolders)
            .filter((folder) =>
                NAMED_ENTITIES_FOLDER_NAMES.has(
                    folder.name.trim().toLowerCase(),
                ),
            )
            .map((folder) => folder.id),
    )
}

export function filterNamedEntitiesTags(
    tagEntities: Record<string, TagPickerTagEntity>,
    namedEntitiesFolderIds: Set<string>,
): Record<string, TagPickerTagEntity> {
    if (namedEntitiesFolderIds.size === 0) {
        return tagEntities
    }

    return Object.fromEntries(
        Object.entries(tagEntities).filter(([, tag]) => {
            if (
                tag.type === 'folder' &&
                NAMED_ENTITIES_FOLDER_NAMES.has(tag.name.trim().toLowerCase())
            ) {
                return false
            }

            return !tag.location?.some((location) =>
                namedEntitiesFolderIds.has(location.parent_id),
            )
        }),
    )
}

export function getTagEntityById(
    tagId: string,
    snapshot: TagPickerRenderSnapshot,
): TagEntity | undefined {
    const globalTag = snapshot.tags.tagEntities[tagId]
    const resourceTag = snapshot.props.libraryResources?.tags.find(
        (tag) => tag.id === tagId,
    )
    const overrideTag = resourceTag ?? snapshot.props.tagEntities?.[tagId]
    if (overrideTag == null) {
        return snapshot.props.libraryResources != null ||
            snapshot.props.tagEntities != null
            ? undefined
            : globalTag
    }
    if (globalTag == null) {
        return overrideTag
    }

    return {
        ...globalTag,
        ...overrideTag,
        user_id: overrideTag.user_id ?? globalTag.user_id,
    }
}

export function getSelectedTagIds(
    snapshot: TagPickerRenderSnapshot,
): Set<string> {
    const { globalState, props } = snapshot
    const tagEntities = snapshot.tags.tagEntities
    const contentIds = props.contentIds ?? []

    if (props.displayContext === 'searchFilters' && !props.contentIds) {
        return new Set(props.selectedTagIds ?? [])
    }

    const selectedTagIds = new Set<string>()
    for (const id of contentIds) {
        const currentContentEntity = getCurrentContentEntity(snapshot)
        const entity =
            resolveContentEntityByAnyId(id, snapshot) ??
            (globalState.currentContentEntity === id
                ? currentContentEntity
                : null)
        if (entity?.tag_ids) {
            for (const tagId of entity.tag_ids) {
                if (tagEntities[tagId]?.type !== 'folder') {
                    selectedTagIds.add(tagId)
                }
            }
        }
    }
    return selectedTagIds
}

export function getCurrentContentEntity(
    snapshot: TagPickerRenderSnapshot,
): ContentEntity | undefined {
    const capability = snapshot.props.contentEntityCache
    if (capability?.resolveCurrentContentEntity != null) {
        return capability.resolveCurrentContentEntity()
    }

    const currentId = snapshot.globalState.currentContentEntity
    return currentId != null
        ? snapshot.globalState.contentEntities?.[currentId]
        : undefined
}

export function resolveContentEntityByAnyId(
    id: string,
    snapshot: TagPickerRenderSnapshot,
) {
    const { globalState } = snapshot
    const contentEntities = globalState.contentEntities ?? {}
    const direct = contentEntities[id]
    if (direct) {
        return direct
    }

    if (globalState.currentContentEntity === id) {
        return getCurrentContentEntity(snapshot) ?? null
    }

    return null
}
