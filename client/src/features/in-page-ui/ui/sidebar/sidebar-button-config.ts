import type {
    MouseEventHandler,
    ReactNode,
} from '@/features/core/logic/react-types'
import type { ActionRibbonItemId } from '@app/common/features/users/types'
import type { Placement } from '@/features/core/ui/components/overlay'
import type { IconSource } from '@/features/icons/types'
import type { ThemeColorToken } from '@/features/ui-theme/types'
import type { Tab } from '../../types'
import type { SidebarLogicState } from './logic-state'

export type ButtonContext = 'sidebar' | 'ribbon'

export interface ButtonConfig {
    icon: IconSource
    iconNode?: ReactNode
    ribbonIconNode?: ReactNode
    /** Fills `icon` with the text colour, for a set state such as saved. */
    iconFilled?: boolean
    hoverIcon?: IconSource
    hoverLabel?: ReactNode
    hoverIconColor?: ThemeColorToken
    label: string
    ariaLabel?: string
    hideSharedFooterLabel?: boolean
    sharedFooterIcon?: IconSource
    sharedFooterAriaLabel?: string
    sharedFooterTooltip?: ReactNode
    buttonType?: 'button' | 'submit' | 'reset'
    badgeCount?: number
    excludedContexts?: ButtonContext[]
    tooltip: ReactNode
    tooltipPlacement?: Placement
    onClick: MouseEventHandler
    iconColor?: ThemeColorToken
    tab?: Tab
    queryMode?: 'search' | 'ask'
    active?: boolean
    isDisabled?: boolean
    onMouseLeave?: MouseEventHandler<HTMLButtonElement>
}

export interface ActionRibbonButtonConfig extends ButtonConfig {
    id: ActionRibbonItemId
}

export function isButtonSelected(
    config: ButtonConfig,
    state: Pick<SidebarLogicState, 'isTagPickerOpen' | 'tab' | 'queryMode'>,
) {
    if (state.isTagPickerOpen) {
        return config.active === true
    }

    if (config.active) {
        return true
    }

    if (config.tab == null || config.tab !== state.tab) {
        return false
    }

    if (config.queryMode != null) {
        return config.queryMode === state.queryMode
    }

    return true
}
