import type { SearchChunkContext } from '@app/common/features/cloud-functions/services/types'
import {
    SearchComponent,
    type ExtUICapabilities,
} from '@/ui-scripts/ui-capabilities'
import type {
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'

////////////////////////////////////////////////////
// MENTION EXTENSION & POPUP USING TIPTAP SUGGESTION
////////////////////////////////////////////////////

/**
 * MentionPopup component that renders in the existing React tree.
 * This allows it to access all React Contexts without re-instantiation.
 */
export const MentionPopup = ({
    editorInstanceId,
    position,
    query,
    onSelect,
    onClose,
}: {
    editorInstanceId: string
    position: {
        x: number
        y: number
    }
    query: string
    onSelect: (
        entity: ContentEntity & {
            searchChunkContext?: SearchChunkContext
        },
    ) => void
    onClose: () => void
}) => {
    return (
        <SearchComponent
            onSelect={onSelect}
            onEscape={onClose}
            initialQuery={query}
            mobileSearchPlaceholder="search or select to insert"
            displayContext="overlay-select"
            editorInstanceId={editorInstanceId}
            position={position}
        />
    )
}

export const TagPickerPopup = ({
    TagPicker,
    editorInstanceId,
    position,
    query,
    onSelect,
    onClose,
}: {
    TagPicker: ExtUICapabilities['editor']['TagPicker']
    editorInstanceId: string
    position: {
        x: number
        y: number
    }
    query: string
    onSelect: (tag: TagEntity) => void
    onClose: () => void
}) => {
    const virtualReference = {
        getBoundingClientRect: (): DOMRect => {
            const rect = new DOMRect(position.x, position.y, 0, 0)
            return rect
        },
    }
    return (
        <TagPicker
            onSelect={onSelect}
            onEscape={onClose}
            virtualReference={virtualReference}
            placement="bottom-start"
            displayContext="editor"
            forcedListMode="lastUsed"
            initialQuery={query}
            editorInstanceId={editorInstanceId}
        />
    )
}
