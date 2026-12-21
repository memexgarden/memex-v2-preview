import type {
    MouseEvent,
    PointerEvent,
} from '@/features/core/logic/react-types'
import type { PromptTemplate } from '@app/common/features/prompt-templates/storage/types'

export interface PromptTemplateRowProps {
    template: PromptTemplate
    isDefault: boolean
    isSelected: boolean
    hideActions: boolean
    alwaysShowActions: boolean
    canEdit: boolean
    canReorder: boolean
    showFavoriteAction: boolean
    writesDisabled: boolean
    dragOffset: number
    isDragging: boolean
    onSelect?: (template: PromptTemplate) => void
    onEdit: (event: MouseEvent) => void
    onDelete: () => void
    onFavoriteToggle: () => void
    onDragStart: (event: PointerEvent) => void
}
