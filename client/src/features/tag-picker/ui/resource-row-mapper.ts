import type { ResourcePickerRow } from '@/features/resource-picker/ui'
import type { TagPickerLogicState } from './tag-picker-logic'

export interface TagNodeRowSource {
    id: string
    rowId: string
    type: 'tag' | 'folder' | 'view' | 'create-tag' | 'create-folder'
    name: string
    depth?: number
    parent_id?: string | null
    isExpanded?: boolean
    isEmpty?: boolean
}

export function buildTagNodeResourceRow<Node extends TagNodeRowSource>({
    tagNode,
    state,
    selectedTagIds,
    selectedViewId,
    rowElementIdPrefix,
    isReadOnly,
    isTagOnlyPicker,
    isTouchMode,
    isMobileEditMode,
    renderEditRow,
}: {
    tagNode: Node
    state: TagPickerLogicState
    selectedTagIds: ReadonlySet<string>
    selectedViewId?: string
    rowElementIdPrefix: string
    isReadOnly: boolean
    isTagOnlyPicker: boolean
    isTouchMode: boolean
    isMobileEditMode: boolean
    renderEditRow: (tagNode: Node) => ResourcePickerRow['customContent']
}): ResourcePickerRow {
    if (state.editingRowId === tagNode.rowId) {
        return {
            id: tagNode.id,
            rowId: tagNode.rowId,
            type:
                tagNode.type === 'create-folder'
                    ? 'create-folder'
                    : tagNode.type === 'create-tag'
                      ? 'create-tag'
                      : tagNode.type,
            title: tagNode.name,
            customContent: renderEditRow(tagNode),
        }
    }

    const isCreationItem =
        tagNode.type === 'create-tag' || tagNode.type === 'create-folder'
    const isStaticFolderMember = tagNode.type === 'view'
    const isFolderAddMenuPinned =
        tagNode.type === 'folder' &&
        state.favoriteAddFolderId === tagNode.id &&
        (state.favoriteAddMenuTarget != null || state.favoriteAddMode != null)
    return {
        id: tagNode.id,
        rowId: tagNode.rowId,
        type:
            tagNode.type === 'create-folder'
                ? 'create-folder'
                : tagNode.type === 'create-tag'
                  ? 'create-tag'
                  : tagNode.type,
        title:
            tagNode.type === 'create-tag'
                ? `Create Tag "${tagNode.name}"`
                : tagNode.type === 'create-folder'
                  ? `Create Folder "${tagNode.name}"`
                  : tagNode.name,
        depth: tagNode.depth,
        selected:
            selectedTagIds.has(tagNode.id) ||
            (tagNode.type === 'view' && tagNode.id === selectedViewId),
        highlighted:
            state.focusedRowId === tagNode.rowId || isFolderAddMenuPinned,
        elementId: `${rowElementIdPrefix}-${tagNode.rowId}`,
        dragging:
            state.draggedItem?.id === tagNode.id &&
            state.draggedItem?.parent_id === tagNode.parent_id,
        dropTarget: state.dropTargetRowId === tagNode.rowId,
        dropPosition:
            state.dropTargetRowId === tagNode.rowId
                ? state.dropPosition
                : undefined,
        dropDepth: state.dropDepth,
        expanded:
            tagNode.type === 'folder'
                ? tagNode.isExpanded ||
                  (state.favoriteAddFolderId === tagNode.id &&
                      state.favoriteAddMode != null)
                : undefined,
        empty: tagNode.isEmpty,
        allowDrag:
            !isCreationItem && !isReadOnly && !isTagOnlyPicker && !isTouchMode,
        allowReorderHandle:
            isMobileEditMode &&
            !isCreationItem &&
            !isStaticFolderMember &&
            !isReadOnly &&
            !isTagOnlyPicker,
        addChildActive: isFolderAddMenuPinned,
        dataAttributes: {
            'data-tag-picker-row-id': tagNode.rowId,
            'data-tag-picker-folder-add-active': isFolderAddMenuPinned
                ? 'true'
                : undefined,
        },
    }
}
