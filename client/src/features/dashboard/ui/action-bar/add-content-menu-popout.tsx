import {
    Menu,
    MenuPopup,
    MenuItem,
} from '@/features/core/ui/components/responsive-menu'
import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import { SourceIcon } from '@/features/icons/source-icon'
import type { Placement } from '@/features/core/ui/components/overlay'
import type { ListMenuItem } from '.'
import { ADD_CONTENT_MENU_OFFSET } from '../../action-bar/layout'

export const DashboardAddContentMenuPopout = (props: {
    isOpen: boolean
    targetElement: HTMLElement | null
    placement?: Placement
    onClose: () => void
    items: ListMenuItem[]
}) => {
    const popoverBinding1 = useResponsiveOverlay({
        kind: 'menu',
        isOpen: props.isOpen,
        targetRef: props.targetElement,
        placement: props.placement,
        offset: ADD_CONTENT_MENU_OFFSET,
        onClose: props.onClose,
    })
    if (!props.targetElement) {
        return null
    }

    return (
        <Menu {...popoverBinding1.rootProps} modal={false}>
            <MenuPopup
                anchor={props.targetElement}
                {...popoverBinding1.positionProps}
                portalProps={popoverBinding1.portalProps}
                {...popoverBinding1.popupProps}
                {...popoverBinding1.focusProps}
                {...popoverBinding1.menuPopupProps}
                aria-label="Add"
                className="w-max"
            >
                {props.items.map((item, index) => (
                    <MenuItem
                        key={item.id ?? index}
                        closeOnClick={false}
                        disabled={item.disabled}
                        aria-label={item.ariaLabel}
                        title={item.title}
                        data-testid={item.testId}
                        onClick={item.onClick}
                    >
                        {item.iconComponent ??
                            (item.icon ? (
                                <SourceIcon
                                    icon={item.icon}
                                    originalImage={item.iconOriginalImage}
                                />
                            ) : null)}
                        {item.content ?? item.label}
                        {item.endAdornment}
                    </MenuItem>
                ))}
            </MenuPopup>
        </Menu>
    )
}
