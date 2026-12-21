import type {
    DragEventHandler,
    MouseEventHandler,
    ReactNode,
    Ref,
} from '@/features/core/logic/react-types'
import type { Placement } from '@/features/core/ui/components/overlay'
import type { IconSource } from '@/features/icons/types'
import type { ThemeColorToken } from '@/features/ui-theme/types'

export type ContextualActionFooterVariant = 'phoneFooter' | 'tabletRibbon'

export interface ContextualActionFooterAction {
    key: string
    icon: IconSource
    /** Fills `icon` with the text colour, for a set state such as saved. */
    iconFilled?: boolean
    iconNode?: ReactNode
    type?: string
    label?: ReactNode
    ariaLabel?: string
    tooltip?: ReactNode
    tooltipPlacement?: Placement
    active?: boolean
    isSelected?: boolean
    isDisabled?: boolean
    iconColor?: ThemeColorToken
    iconColorValue?: string
    iconBackgroundColor?: string
    containerRef?: Ref<HTMLDivElement>
    buttonRef?: Ref<HTMLButtonElement>
    onClick?: MouseEventHandler<HTMLButtonElement>
    onMouseDown?: MouseEventHandler<HTMLButtonElement>
    onMouseLeave?: MouseEventHandler<HTMLButtonElement>
    button?: ReactNode
    dropdown?: ReactNode
}

export interface ContextualActionFooterDropZone {
    isActive: boolean
    isDragOver?: boolean
    label: string
    onDragOver: DragEventHandler<HTMLElement>
    onDragLeave: DragEventHandler<HTMLElement>
    onDrop: DragEventHandler<HTMLElement>
}
