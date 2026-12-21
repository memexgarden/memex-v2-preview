import { Logic } from '@app/common/features/core/logic/logic'
import { collectPositiveViewExpressionTagIds } from '@app/common/features/views/types'
import {
    FOLDER_MEMBER_DRAG_MIME_TYPE,
    SEARCH_RESULT_DRAG_MIME_TYPE,
    parseSearchResultDragPayload,
    serializeFolderMemberDragPayload,
} from '@/features/tag-picker/drag-drop'
import type { ResourcePickerRow } from '@/features/resource-picker/types'
import type { ResourceRowMenuAction } from '@/features/core/ui/components/resource-row'
import type { ViewOptionsListProps } from './view-options-list'

export interface ViewOptionsListState {
    query: string
    expandedViewRowIds: Record<string, boolean>
    dropTargetRowId?: string
    dropPosition?: 'inside'
    dropDepth?: number
}

export type ViewOptionsListDependencies = Record<never, never>

export class ViewOptionsListLogic extends Logic<
    ViewOptionsListDependencies & { initialInputs: ViewOptionsListProps },
    ViewOptionsListState
> {
    constructor(
        deps: ViewOptionsListDependencies & {
            initialInputs: ViewOptionsListProps
        },
    ) {
        super({
            deps,
            initialState: { query: '', expandedViewRowIds: {} },
        })
    }

    setQuery = (query: string) => {
        this.setState({ query })
    }

    toggleViewRowExpansion = (rowId: string) => {
        const expandedViewRowIds = { ...this.state.expandedViewRowIds }
        if (expandedViewRowIds[rowId]) {
            delete expandedViewRowIds[rowId]
        } else {
            expandedViewRowIds[rowId] = true
        }
        this.setState({ expandedViewRowIds })
    }

    setDropTarget = (rowId: string, depth: number) => {
        if (
            this.state.dropTargetRowId === rowId &&
            this.state.dropPosition === 'inside' &&
            this.state.dropDepth === depth
        ) {
            return
        }

        this.setState({
            dropTargetRowId: rowId,
            dropPosition: 'inside',
            dropDepth: depth,
        })
    }

    clearDropTarget = () => {
        if (
            this.state.dropTargetRowId == null &&
            this.state.dropPosition == null &&
            this.state.dropDepth == null
        ) {
            return
        }

        this.setState({
            dropTargetRowId: undefined,
            dropPosition: undefined,
            dropDepth: undefined,
        })
    }

    selectRow = (row: ResourcePickerRow) => {
        const props = this.currentInputs
        if (row.rowId === 'selected-views') {
            props.onToggleSelectedViewsExpanded?.()
            return
        }
        if (row.type === 'content-scope') {
            if (props.context === 'filterSidebar') {
                const scope = row.id === 'my-library' ? 'library' : 'all'
                void props.onSelectContentScope?.(scope)
            }
            return
        }
        if (row.type === 'tag') {
            void props.onSelectTagId?.(row.id)
            return
        }
        if (row.type !== 'view' || row.view == null) {
            return
        }
        if (props.context === 'favoriteAdd') {
            void props.onAddViewToFavorites(row.view)
            return
        }

        const active =
            props.isViewActive?.(row.view) ??
            row.view.id === props.selectedViewId
        void props.onSelectView(active ? undefined : row.view.id)
    }

    runMenuAction = (row: ResourcePickerRow, action: ResourceRowMenuAction) => {
        const props = this.currentInputs
        if (row.view == null) {
            return
        }
        if (action.id === 'share') {
            props.onShareView?.(row.view)
        } else if (action.id === 'add-to-ai') {
            props.onAddViewToAIChat?.(row.view)
        } else if (action.id === 'edit') {
            props.onEditView?.(row.view)
        }
    }

    toggleRowExpansion = (row: ResourcePickerRow) => {
        if (row.type === 'view') {
            this.toggleViewRowExpansion(row.rowId)
        }
    }

    startRowDrag = (row: ResourcePickerRow, event: React.DragEvent) => {
        if (row.type !== 'view') {
            return
        }
        event.dataTransfer.effectAllowed = 'copy'
        event.dataTransfer.setData(
            FOLDER_MEMBER_DRAG_MIME_TYPE,
            serializeFolderMemberDragPayload({
                type: 'view',
                viewId: row.id,
            }),
        )
    }

    dragOverRow = (row: ResourcePickerRow, event: React.DragEvent) => {
        const props = this.currentInputs
        if (
            row.type === 'tag' &&
            props.onDropSearchResultOnTag != null &&
            Array.from(event.dataTransfer?.types ?? []).includes(
                SEARCH_RESULT_DRAG_MIME_TYPE,
            )
        ) {
            event.preventDefault()
            event.stopPropagation()
            event.dataTransfer.dropEffect = 'copy'
            this.setDropTarget(row.rowId, row.depth ?? 0)
            return
        }

        if (
            row.view == null ||
            props.onDropSearchResultOnView == null ||
            collectPositiveViewExpressionTagIds(row.view.scope.expression)
                .length === 0 ||
            !Array.from(event.dataTransfer?.types ?? []).includes(
                SEARCH_RESULT_DRAG_MIME_TYPE,
            )
        ) {
            return
        }
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'copy'
        this.setDropTarget(row.rowId, row.depth ?? 0)
    }

    dragLeaveRow = (row: ResourcePickerRow) => {
        if (this.state.dropTargetRowId === row.rowId) {
            this.clearDropTarget()
        }
    }

    dropOnRow = (row: ResourcePickerRow, event: React.DragEvent) => {
        const props = this.currentInputs
        if (row.type === 'tag' && props.onDropSearchResultOnTag != null) {
            const payload = parseSearchResultDragPayload(
                event.dataTransfer.getData(SEARCH_RESULT_DRAG_MIME_TYPE),
            )
            if (payload == null) {
                return
            }

            event.preventDefault()
            event.stopPropagation()
            this.clearDropTarget()
            void props.onDropSearchResultOnTag({
                contentId: payload.contentId,
                tagId: row.id,
                tagName: row.tag?.name ?? row.title,
            })
            return
        }

        if (row.view == null || props.onDropSearchResultOnView == null) {
            return
        }

        const payload = parseSearchResultDragPayload(
            event.dataTransfer.getData(SEARCH_RESULT_DRAG_MIME_TYPE),
        )
        const tagIds = collectPositiveViewExpressionTagIds(
            row.view.scope.expression,
        )
        if (payload == null || tagIds.length === 0) {
            return
        }

        event.preventDefault()
        event.stopPropagation()
        this.clearDropTarget()
        void props.onDropSearchResultOnView({
            contentId: payload.contentId,
            view: row.view,
            tagIds,
        })
    }
}
