import { getSpecialTagTypeFromTag } from '@app/common/features/page-interactions/types'
import type { ViewListItem } from '@app/common/features/views/types'
import type { TagPickerTreeNode } from './tag-picker-logic'
import {
    shouldEnableListModeToggle,
    getVisibleLastUsedNodes,
    getAvailableTagFolders,
    getAvailableViews,
    getAvailableTagEntities,
    isAddToContentContext,
    getRootFolderId,
    getViewTagIds,
    getViewTagEntities,
    isSpecialFolderId,
    getPinnedSelectedTags,
    isSelectableTagEntity,
} from './tree-model'
import type {
    TagPickerLibrarySnapshot,
    TagPickerRenderSnapshot,
} from './tree-model'

export function getFlatFilterTagNodes(
    snapshot: TagPickerLibrarySnapshot,
    search: string,
    readOnly: boolean | undefined,
): TagPickerTreeNode[] {
    const query = search.trim().toLowerCase()
    const rootFolderId = getRootFolderId(snapshot)
    const tagEntities = getAvailableTagEntities(snapshot)
    const usesServerTagIds =
        snapshot.state?.serverTagIds != null &&
        snapshot.props.libraryResources == null &&
        snapshot.props.tagEntities == null
    const isWaitingForServerSearch =
        usesServerTagIds && snapshot.state?.serverTagsLoadState === 'running'

    let orderedTags: Array<(typeof tagEntities)[string]>
    if (usesServerTagIds && !(isWaitingForServerSearch && query.length > 0)) {
        const seenIds = new Set<string>()
        const serverTagIdSet = new Set(snapshot.state?.serverTagIds ?? [])
        const selectedNotInPage = (snapshot.props.selectedTagIds ?? [])
            .filter((tagId) => !serverTagIdSet.has(tagId))
            .map((tagId) => tagEntities[tagId])
            .filter(
                (tag): tag is (typeof tagEntities)[string] =>
                    tag != null &&
                    Boolean(tag.id) &&
                    tag.hidden !== true &&
                    getSpecialTagTypeFromTag(tag) == null &&
                    (!query || tag.name.toLowerCase().includes(query)),
            )
            .sort((left, right) => left.name.localeCompare(right.name))

        orderedTags = []
        for (const tag of selectedNotInPage) {
            if (seenIds.has(tag.id)) continue
            seenIds.add(tag.id)
            orderedTags.push(tag)
        }
        for (const tagId of snapshot.state?.serverTagIds ?? []) {
            if (seenIds.has(tagId)) continue
            const tag = tagEntities[tagId]
            if (
                tag != null &&
                Boolean(tag.id) &&
                tag.hidden !== true &&
                // Interaction tags (likes, bookmarks, ...) are filtered from the X post content type instead.
                getSpecialTagTypeFromTag(tag) == null &&
                (!query || tag.name.toLowerCase().includes(query))
            ) {
                seenIds.add(tag.id)
                orderedTags.push(tag)
            }
        }
    } else {
        orderedTags = Object.values(tagEntities)
            .filter(
                (tag) =>
                    tag.id &&
                    tag.hidden !== true &&
                    // Interaction tags (likes, bookmarks, ...) are filtered from the X post content type instead.
                    getSpecialTagTypeFromTag(tag) == null &&
                    (!query || tag.name.toLowerCase().includes(query)),
            )
            .sort((left, right) => left.name.localeCompare(right.name))
    }

    const nodes: TagPickerTreeNode[] = orderedTags.map((tag, index) => ({
        id: tag.id,
        rowId: `view-filter-${tag.id}`,
        name: tag.name,
        type: 'tag',
        user_id: tag.user_id,
        isExpanded: false,
        depth: 0,
        parent_id: rootFolderId,
        position: index,
    }))
    const hasExactMatch =
        nodes.some((node) => node.name.toLowerCase() === query) ||
        Object.values(tagEntities).some(
            (tag) => tag.name.toLowerCase() === query,
        )
    if (
        !readOnly &&
        query.length > 0 &&
        !hasExactMatch &&
        !isWaitingForServerSearch
    ) {
        nodes.push({
            id: 'create-tag',
            rowId: 'create-tag',
            name: search.trim(),
            type: 'create-tag',
            isExpanded: false,
            depth: 0,
            position: Infinity,
            parent_id: rootFolderId,
        })
    }
    return nodes
}

export function getVisibleNodes(
    snapshot: TagPickerRenderSnapshot,
): TagPickerTreeNode[] {
    if (
        shouldEnableListModeToggle(snapshot) &&
        snapshot.state.listMode === 'lastUsed'
    ) {
        return getVisibleLastUsedNodes(snapshot)
    }
    if (
        snapshot.props.displayContext === 'searchFilters' &&
        snapshot.props.hideFolders === true
    ) {
        return getFlatFilterTagNodes(
            snapshot,
            snapshot.state.query,
            snapshot.props.readOnly,
        )
    }

    const query = snapshot.state.query.trim().toLowerCase()
    const nodes: TagPickerTreeNode[] = []

    const globalState = snapshot.globalState
    const tagFolders = getAvailableTagFolders(snapshot)
    const tagEntities = getAvailableTagEntities(snapshot)
    const viewsById = Object.fromEntries(
        getAvailableViews(snapshot).map((view) => [view.id, view]),
    )

    const isFiltering = snapshot.props.displayContext === 'searchFilters'
    const hideFolders = snapshot.props.hideFolders === true
    const rootFolderId = getRootFolderId(snapshot)
    const shouldShowView = (view?: ViewListItem): view is ViewListItem =>
        view != null &&
        (!isAddToContentContext(snapshot) || getViewTagIds(view).length > 0)
    const viewMatchesQuery = (view: ViewListItem): boolean => {
        if (!query) {
            return true
        }
        const tagText = getViewTagEntities(view, snapshot)
            .map((tag) => tag.name)
            .join(' ')
        return [view.title, view.description, tagText]
            .join(' ')
            .toLowerCase()
            .includes(query)
    }

    const ancestorFolderIds = new Set<string>()
    const flattenTree = (
        folderId: string,
        depth: number,
        parent_id?: string,
    ) => {
        if (!folderId || ancestorFolderIds.has(folderId)) return
        const folder = tagFolders[folderId]
        if (!folder) return

        if (!isFiltering && isSpecialFolderId(folderId)) {
            return
        }

        const descendantFolderIds = new Set(ancestorFolderIds)
        ancestorFolderIds.add(folderId)
        const name = folder.name
        const selfMatches = !hideFolders && name.toLowerCase().includes(query)

        const hasMatchingChild = (fid: string): boolean => {
            const f = tagFolders[fid]
            if (!f || descendantFolderIds.has(fid)) return false
            descendantFolderIds.add(fid)
            return f.members.some((child) => {
                if (child.type === 'folder') {
                    if (
                        descendantFolderIds.has(child.id) ||
                        (!isFiltering && isSpecialFolderId(child.id))
                    ) {
                        return false
                    }
                    const childFolder = tagFolders[child.id]
                    return (
                        (!hideFolders &&
                            childFolder?.name.toLowerCase().includes(query)) ||
                        hasMatchingChild(child.id)
                    )
                } else if (child.type === 'tag') {
                    const tag = tagEntities[child.id]
                    if (tag && getSpecialTagTypeFromTag(tag) != null) {
                        return false
                    }
                    return tag?.name.toLowerCase().includes(query)
                } else if (child.type === 'view' && !hideFolders) {
                    const view = viewsById[child.id]
                    return shouldShowView(view) && viewMatchesQuery(view)
                }
                return false
            })
        }

        const childMatches = hasMatchingChild(folderId)
        const shouldShow =
            folderId === rootFolderId || !query || selfMatches || childMatches
        const addNewEntryNode = (position: number) => {
            const newEntryRowId = `${folderId}-new-entry`
            nodes.push({
                id: 'new-entry',
                rowId: newEntryRowId,
                name: snapshot.state.newEntryName || '',
                type:
                    snapshot.state.creatingType === 'folder' ? 'folder' : 'tag',
                isExpanded: false,
                depth: folderId === rootFolderId ? 0 : depth + 1,
                parent_id: folderId,
                position,
            })
        }

        if (shouldShow && folderId !== rootFolderId && !hideFolders) {
            const isExpanded = query
                ? selfMatches || childMatches
                : !!snapshot.state.expandedFolders[folderId]

            const parentFolder = parent_id
                ? tagFolders[parent_id]
                : tagFolders[rootFolderId]
            const position =
                parentFolder?.members.find((c) => c.id === folderId)
                    ?.position ?? 0
            const rowId = `${parent_id ?? rootFolderId}-${folderId}-${position}`

            nodes.push({
                id: folderId,
                rowId,
                name,
                type: 'folder',
                isExpanded,
                isEmpty: folder.members.length === 0,
                depth,
                parent_id: parent_id ?? rootFolderId,
                position,
            })

            if (isExpanded) {
                if (
                    snapshot.state.creatingInFolderId === folderId &&
                    snapshot.state.creatingAtTop === true
                ) {
                    addNewEntryNode(-Infinity)
                }
                const sortedMembers = [...folder.members].sort(
                    (a, b) => a.position - b.position,
                )
                for (const child of sortedMembers) {
                    if (child.type === 'folder') {
                        flattenTree(child.id, depth + 1, folderId)
                    } else if (child.type === 'tag') {
                        const tag = tagEntities[child.id]
                        if (tag && getSpecialTagTypeFromTag(tag) != null) {
                            continue
                        }
                        if (
                            tag &&
                            tag.id &&
                            (!query || tag.name.toLowerCase().includes(query))
                        ) {
                            const tagRowId = `${folderId}-${tag.id}-${child.position}`
                            nodes.push({
                                id: tag.id,
                                rowId: tagRowId,
                                name: tag.name,
                                type: 'tag',
                                user_id: tag.user_id,
                                isExpanded: false,
                                depth: depth + 1,
                                parent_id: folderId,
                                position: child.position,
                            })
                        }
                    } else if (child.type === 'view' && !hideFolders) {
                        const view = viewsById[child.id]
                        if (shouldShowView(view) && viewMatchesQuery(view)) {
                            const viewRowId = `${folderId}-${view.id}-${child.position}`
                            nodes.push({
                                id: view.id,
                                rowId: viewRowId,
                                name: view.title,
                                type: 'view',
                                isExpanded: false,
                                depth: depth + 1,
                                parent_id: folderId,
                                position: child.position,
                            })
                        }
                    }
                }
            }
        } else if (folderId === rootFolderId || hideFolders) {
            if (
                snapshot.state.creatingInFolderId === folderId &&
                snapshot.state.creatingAtTop === true
            ) {
                addNewEntryNode(-Infinity)
            }
            const sortedMembers = [...folder.members].sort(
                (a, b) => a.position - b.position,
            )
            for (const child of sortedMembers) {
                if (child.type === 'folder') {
                    flattenTree(child.id, 0, rootFolderId)
                } else if (child.type === 'tag') {
                    const tag = tagEntities[child.id]
                    if (tag && getSpecialTagTypeFromTag(tag) != null) {
                        continue
                    }
                    if (
                        tag &&
                        tag.id &&
                        (!query || tag.name.toLowerCase().includes(query))
                    ) {
                        const tagRowId = `${rootFolderId}-${tag.id}-${child.position}`
                        nodes.push({
                            id: tag.id,
                            rowId: tagRowId,
                            name: tag.name,
                            type: 'tag',
                            user_id: tag.user_id,
                            isExpanded: false,
                            depth: 0,
                            parent_id: rootFolderId,
                            position: child.position,
                        })
                    }
                } else if (child.type === 'view' && !hideFolders) {
                    const view = viewsById[child.id]
                    if (shouldShowView(view) && viewMatchesQuery(view)) {
                        const viewRowId = `${rootFolderId}-${view.id}-${child.position}`
                        nodes.push({
                            id: view.id,
                            rowId: viewRowId,
                            name: view.title,
                            type: 'view',
                            isExpanded: false,
                            depth: 0,
                            parent_id: rootFolderId,
                            position: child.position,
                        })
                    }
                }
            }
        }

        if (
            snapshot.state.creatingInFolderId === folderId &&
            snapshot.state.creatingAtTop !== true
        ) {
            addNewEntryNode(Infinity)
        }
        ancestorFolderIds.delete(folderId)
    }

    flattenTree(rootFolderId, 0)

    if (query.length === 0) {
        const favouriteTagIds = new Set<string>()
        const visitedFolderIds = new Set<string>()
        const collectFavouriteTagIds = (folderId: string) => {
            // A folder inside its own subtree would otherwise recurse forever.
            if (
                visitedFolderIds.has(folderId) ||
                (!isFiltering && isSpecialFolderId(folderId))
            ) {
                return
            }
            visitedFolderIds.add(folderId)
            for (const member of tagFolders[folderId]?.members ?? []) {
                if (member.type === 'folder') {
                    collectFavouriteTagIds(member.id)
                } else if (member.type === 'tag') {
                    favouriteTagIds.add(member.id)
                }
            }
        }
        collectFavouriteTagIds(rootFolderId)

        const pinnedNodes: TagPickerTreeNode[] = getPinnedSelectedTags(
            tagEntities,
            snapshot,
        )
            .filter((tag) => !favouriteTagIds.has(tag.id))
            .map((tag) => ({
                id: tag.id,
                rowId: `selected-${tag.id}`,
                name: tag.name,
                type: 'tag' as const,
                user_id: tag.user_id,
                isExpanded: false,
                depth: 0,
                parent_id: rootFolderId,
                position: -Infinity,
                isPinnedSelection: true,
            }))
        nodes.unshift(...pinnedNodes)
    }

    const usesServerTagIds =
        snapshot.state.serverTagIds != null &&
        snapshot.props.libraryResources == null &&
        snapshot.props.tagEntities == null
    const isWaitingForServerSearch =
        usesServerTagIds && snapshot.state.serverTagsLoadState === 'running'

    if (query.length > 0) {
        const existingNodeIds = new Set(nodes.map((node) => node.id))
        const cacheMatches =
            usesServerTagIds && !isWaitingForServerSearch
                ? (snapshot.state.serverTagIds ?? [])
                      .map((tagId) => tagEntities[tagId])
                      .filter(
                          (tag): tag is (typeof tagEntities)[string] =>
                              tag != null &&
                              isSelectableTagEntity(tag) &&
                              !existingNodeIds.has(tag.id) &&
                              tag.name.toLowerCase().includes(query),
                      )
                : Object.values(tagEntities)
                      .filter(
                          (tag) =>
                              isSelectableTagEntity(tag) &&
                              !existingNodeIds.has(tag.id) &&
                              tag.name.toLowerCase().includes(query),
                      )
                      .sort((a, b) => a.name.localeCompare(b.name))

        for (const [index, tag] of cacheMatches.entries()) {
            nodes.push({
                id: tag.id,
                rowId: `cache-match-${tag.id}`,
                name: tag.name,
                type: 'tag',
                user_id: tag.user_id,
                isExpanded: false,
                depth: 0,
                position: nodes.length + index,
                parent_id: rootFolderId,
            })
        }
    }

    if (
        !snapshot.props.readOnly &&
        query.length > 0 &&
        !isWaitingForServerSearch
    ) {
        const allTagsList = Object.values(tagEntities)
        const hasExactMatch = allTagsList.some(
            (tag) => tag.name.toLowerCase() === query,
        )
        if (!hasExactMatch) {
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
            if (!hideFolders) {
                nodes.push({
                    id: 'create-folder',
                    rowId: 'create-folder',
                    name: snapshot.state.query.trim(),
                    type: 'create-folder',
                    isExpanded: false,
                    depth: 0,
                    position: Infinity,
                    parent_id: rootFolderId,
                })
            }
        }
    }

    return nodes
}
