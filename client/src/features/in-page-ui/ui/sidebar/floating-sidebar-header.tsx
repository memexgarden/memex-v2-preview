import type { FC } from 'react'
import { XIcon } from '@/features/icons'
import type { ActionRibbonItemId } from '@app/common/features/users/types'
import { Button } from '@/features/core/ui/coss/button'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { SourceIcon } from '@/features/icons/source-icon'
import type { SidebarLogicState } from './logic-state'
import { SidebarLayoutMenu } from './sidebar-layout-menu'
import type { SidebarLayout } from './sidebar-layout-menu-logic'
import {
    isButtonSelected,
    type ActionRibbonButtonConfig,
} from './sidebar-button-config'

const ACTION_IDS: ActionRibbonItemId[] = [
    'savePage',
    'notes',
    'search',
    'addTags',
    'ask',
]
/** These open a view of the panel, so they show as pressed while it is open. */
const TOGGLE_ACTION_IDS = new Set<ActionRibbonItemId>([
    'notes',
    'search',
    'addTags',
    'ask',
])

export interface FloatingSidebarHeaderProps {
    buttonConfigs: ActionRibbonButtonConfig[]
    selection: Pick<SidebarLogicState, 'isTagPickerOpen' | 'tab' | 'queryMode'>
    portalRoot?: HTMLElement
    onSelectLayout: (layout: SidebarLayout) => void
    onClose: () => void
}

/** The floating panel's icon buttons. The empty space between them is the drag handle. */
export const FloatingSidebarHeader: FC<FloatingSidebarHeaderProps> = (
    props,
) => {
    const actions = ACTION_IDS.flatMap((id) => {
        const config = props.buttonConfigs.find((entry) => entry.id === id)
        return config == null ? [] : [config]
    })
    return (
        <>
            <div className="flex items-center gap-1">
                {actions.map((config) => {
                    const icon = (
                        <SourceIcon
                            icon={config.icon}
                            size="16px"
                            filled={config.iconFilled}
                        />
                    )
                    const ariaLabel = config.ariaLabel ?? config.label
                    const pressed = TOGGLE_ACTION_IDS.has(config.id)
                        ? isButtonSelected(config, props.selection)
                        : undefined
                    return (
                        <LazyTooltip
                            key={config.id}
                            portalContainer={props.portalRoot}
                            placement="bottom"
                            offset={4}
                            content={config.tooltip}
                            render={
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label={ariaLabel}
                                    aria-pressed={pressed}
                                    data-pressed={pressed ? '' : undefined}
                                    disabled={config.isDisabled}
                                    onClick={config.onClick}
                                    onMouseLeave={config.onMouseLeave}
                                >
                                    {icon}
                                </Button>
                            }
                        />
                    )
                })}
            </div>
            <div className="flex items-center gap-1">
                <SidebarLayoutMenu
                    value="floating"
                    onSelect={props.onSelectLayout}
                    surface="header"
                    portalRoot={props.portalRoot}
                />
                <LazyTooltip
                    portalContainer={props.portalRoot}
                    placement="bottom"
                    offset={4}
                    content="Close"
                    render={
                        <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Close"
                            onClick={props.onClose}
                        >
                            <XIcon className="shrink-0" />
                        </Button>
                    }
                />
            </div>
        </>
    )
}
