import type { FC } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    Menu,
    MenuPopup,
    MenuRadioGroup,
    MenuRadioItem,
} from '@/features/core/ui/components/responsive-menu'
import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import {
    PanelRightIcon,
    PictureInPicture2Icon,
    SquareSplitHorizontalIcon,
} from '@/features/icons'
import {
    SidebarLayoutMenuLogic,
    type SidebarLayout,
} from './sidebar-layout-menu-logic'

const LAYOUT_OPTION_BY_VALUE = {
    sideBySide: {
        value: 'sideBySide',
        label: 'Side by side',
        Icon: SquareSplitHorizontalIcon,
    },
    overlay: {
        value: 'overlay',
        label: 'Sidebar overlay',
        Icon: PanelRightIcon,
    },
    floating: {
        value: 'floating',
        label: 'Floating',
        Icon: PictureInPicture2Icon,
    },
} as const satisfies Record<SidebarLayout, unknown>

const LAYOUT_OPTIONS = Object.values(LAYOUT_OPTION_BY_VALUE)

interface SidebarLayoutMenuProps {
    value: SidebarLayout
    onSelect: (layout: SidebarLayout) => void
    /** The docked sidebar's rail uses its larger buttons; the floating panel's header its smaller ones. */
    surface: 'rail' | 'header'
    portalRoot?: HTMLElement
}

export const SidebarLayoutMenu: FC<SidebarLayoutMenuProps> = (props) => {
    const { logic, state } = useLogic({
        LogicClass: SidebarLayoutMenuLogic,
        deps: {},
        inputs: { onSelect: props.onSelect },
    })
    const { setTriggerElement } = logic
    const isRail = props.surface === 'rail'
    const overlay = useResponsiveOverlay({
        kind: 'menu',
        isOpen: state.isOpen,
        onClose: logic.close,
        targetRef: state.triggerElement,
        placement: isRail ? 'left-start' : 'bottom-end',
        offset: 4,
        portalContainer: props.portalRoot,
        documentSurface: 'injected',
    })
    const current = LAYOUT_OPTION_BY_VALUE[props.value]
    const trigger = (
        <LazyTooltip
            portalContainer={props.portalRoot}
            render={
                <Button
                    ref={setTriggerElement}
                    variant="ghost"
                    size={isRail ? 'icon-xl' : 'icon'}
                    aria-label={`Sidebar layout: ${current.label}`}
                    aria-haspopup="menu"
                    aria-expanded={state.isOpen}
                    onClick={logic.toggle}
                >
                    <current.Icon
                        className={cn(
                            'shrink-0',
                            isRail && 'size-4.5 sm:size-4',
                        )}
                    />
                </Button>
            }
            side={isRail ? 'left' : 'bottom'}
            align="center"
            sideOffset={4}
            content={`Layout: ${current.label}`}
        />
    )
    return (
        <>
            {isRail ? (
                <div className="flex size-11 flex-none items-center justify-center sm:size-10">
                    {trigger}
                </div>
            ) : (
                trigger
            )}
            {state.isOpen && state.triggerElement ? (
                <Menu {...overlay.rootProps} modal={false}>
                    <MenuPopup
                        anchor={state.triggerElement}
                        {...overlay.positionProps}
                        portalProps={overlay.portalProps}
                        {...overlay.popupProps}
                        {...overlay.focusProps}
                        {...overlay.menuPopupProps}
                        aria-label="Sidebar layout"
                        className="w-max"
                    >
                        <MenuRadioGroup
                            value={props.value}
                            onValueChange={logic.selectLayout}
                        >
                            {LAYOUT_OPTIONS.map((option) => (
                                <MenuRadioItem
                                    key={option.value}
                                    value={option.value}
                                    icon={<option.Icon className="shrink-0" />}
                                >
                                    {option.label}
                                </MenuRadioItem>
                            ))}
                        </MenuRadioGroup>
                    </MenuPopup>
                </Menu>
            ) : null}
        </>
    )
}
