import type React from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { DrawerMenu, DrawerMenuSeparator } from '@/features/core/ui/coss/drawer'
import { MOBILE_GLASS_BOTTOM_ICON_CLASS } from '@/features/core/ui/mobile-glass'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { CommentIcon, PencilIcon } from '@/features/icons'
import { SourceIcon } from '@/features/icons/source-icon'
import { MobileBottomSheetPortal } from '@/features/mobile-bottom-sheet'
import { MobileSheetButton } from '@/features/core/ui/mobile-sheet-button'
import {
    PhoneShellBars,
    type PhoneShellActionConfig,
    type PhoneShellBarsProps,
} from './bars'
import { PhoneShellLogic } from '../phone-shell-logic'
import type { PhoneShellActionId, PhoneShellHostAdapter } from '../types'

export { PhoneShellBars, type PhoneShellActionConfig, type PhoneShellBarsProps }
export type {
    PhoneShellActionId,
    PhoneShellBarsPlacement,
    PhoneShellHostAdapter,
    PhoneShellMenuItem,
    ReaderDocumentPagePart,
} from '../types'

/** Height of the route and tag bottom sheets in the shared phone frame. */
export const PHONE_SHELL_ROUTE_SHEET_HEIGHT = '95vh'

export interface PhoneShellProps {
    adapter: PhoneShellHostAdapter
    portalContainer: Element | DocumentFragment | null
    /** Button configs keyed by PhoneShellActionId (except 'tools', which PhoneShell wires to adapter.renderToolsSheet). */
    actionConfigs: Partial<
        Record<Exclude<PhoneShellActionId, 'tools'>, PhoneShellActionConfig>
    >
    isRouteSheetOpen: boolean
    routeSheetContent: React.ReactNode
    onCloseRouteSheet: () => void
    isTagSheetOpen: boolean
    tagSheetContent: React.ReactNode
    onCloseTagSheet: () => void
    isMenuSheetOpen: boolean
    menuTriggerViewportY: number | null
    menuSheetContent: React.ReactNode
    onToggleMenuSheet: (triggerViewportY: number | null) => void
    onCloseMenuSheet: () => void
    /** The host owns the Tools sheet open state. */
    isToolsSheetOpen: boolean
    /** Opens the Tools sheet (closing the host's other sheets first) or closes it. */
    onToggleToolsSheet: () => void
    onCloseToolsSheet: () => void
}

function renderPhoneShellActionIcon(
    action: PhoneShellActionConfig,
): React.ReactNode {
    return (
        <SourceIcon
            icon={action.icon}
            className={cn(
                MOBILE_GLASS_BOTTOM_ICON_CLASS,
                action.icon === CommentIcon &&
                    action.iconFilled &&
                    'fill-current/30',
            )}
            filled={action.iconFilled}
        />
    )
}

/**
 * Shared phone frame used by every phone host (in-app browser and `/read`
 * reader): floating glass top bar (Back, title pill, "…"), floating glass
 * bottom bar, and bottom sheets for routes, tags, tools and the "…" menu.
 */
export function PhoneShell(props: PhoneShellProps) {
    const {
        adapter,
        portalContainer,
        actionConfigs,
        isRouteSheetOpen,
        routeSheetContent,
        onCloseRouteSheet,
        isTagSheetOpen,
        tagSheetContent,
        onCloseTagSheet,
        isMenuSheetOpen,
        menuSheetContent,
        onToggleMenuSheet,
        onCloseMenuSheet,
        isToolsSheetOpen,
        onToggleToolsSheet,
        onCloseToolsSheet,
    } = props

    const hasToolsSheet = adapter.renderToolsSheet != null
    const { logic } = useLogic({
        LogicClass: PhoneShellLogic,
        deps: {},
        inputs: {
            isRouteSheetOpen,
            isTagSheetOpen,
            isMenuSheetOpen,
            isToolsSheetOpen,
            hasToolsSheet,
            onToggleMenuSheet,
            onCloseMenuSheet,
            onToggleToolsSheet,
            onCloseToolsSheet,
        },
    })

    const hostMenuItems = adapter.menuItems ?? []
    const resolvedActionConfigs: Partial<
        Record<PhoneShellActionId, PhoneShellActionConfig>
    > = {}
    for (const actionId of adapter.actionIds) {
        if (actionId === 'tools') {
            if (hasToolsSheet) {
                resolvedActionConfigs.tools = {
                    icon: PencilIcon,
                    label: 'Tools',
                    ariaLabel: 'Tools',
                    active: isToolsSheetOpen,
                    onClick: logic.handleToolsClick,
                }
            }
            continue
        }
        const config = actionConfigs[actionId]
        if (config != null) {
            resolvedActionConfigs[actionId] = {
                ...config,
                onClick: (event) =>
                    logic.handleActionClick(event, config.onClick),
            }
        }
    }

    return (
        <>
            <PhoneShellBars
                adapter={adapter}
                actionConfigs={resolvedActionConfigs}
                isMenuSheetOpen={isMenuSheetOpen}
                onToggleMenuSheet={logic.toggleMenuSheet}
                renderIcon={renderPhoneShellActionIcon}
            />
            {portalContainer != null ? (
                <MobileBottomSheetPortal
                    portalContainer={portalContainer}
                    isOpen={isRouteSheetOpen}
                    // Kept mounted, so each route keeps its progress while the sheet is closed.
                    keepMounted
                    ariaLabel="Memex"
                    panelTestId="mobile-browser-route-sheet"
                    panelHeight={PHONE_SHELL_ROUTE_SHEET_HEIGHT}
                    contentVariant="content"
                    scrollable={false}
                    onClose={onCloseRouteSheet}
                >
                    <div className="absolute inset-x-0 top-0 bottom-(--memex-native-safe-area-inset-bottom,0px) flex flex-col pt-4">
                        {routeSheetContent}
                    </div>
                </MobileBottomSheetPortal>
            ) : null}
            {portalContainer != null ? (
                <MobileBottomSheetPortal
                    portalContainer={portalContainer}
                    isOpen={isTagSheetOpen}
                    keepAlive
                    ariaLabel="Tags"
                    panelHeight={PHONE_SHELL_ROUTE_SHEET_HEIGHT}
                    contentVariant="content"
                    bodyPadding="none"
                    // The picker's list scrolls. A scrolling sheet would let it render every tag.
                    scrollable={false}
                    onClose={onCloseTagSheet}
                >
                    {tagSheetContent}
                </MobileBottomSheetPortal>
            ) : null}
            {isToolsSheetOpen &&
            adapter.renderToolsSheet != null &&
            portalContainer != null ? (
                <MobileBottomSheetPortal
                    portalContainer={portalContainer}
                    ariaLabel="Tools"
                    panelTestId="phone-shell-tools-sheet"
                    contentVariant="actions"
                    bodyPadding="default"
                    onClose={logic.closeToolsSheet}
                >
                    {adapter.renderToolsSheet()}
                </MobileBottomSheetPortal>
            ) : null}
            {isMenuSheetOpen && portalContainer != null ? (
                <MobileBottomSheetPortal
                    portalContainer={portalContainer}
                    ariaLabel="More"
                    triggerViewportY={props.menuTriggerViewportY}
                    onClose={onCloseMenuSheet}
                >
                    <div className="flex flex-col gap-3 p-6">
                        {hostMenuItems.length > 0 ? (
                            <>
                                <DrawerMenu>
                                    {hostMenuItems.map((item) => (
                                        <MobileSheetButton
                                            key={item.id}
                                            onClick={() =>
                                                logic.handleMenuItemSelect(item)
                                            }
                                        >
                                            {item.label}
                                        </MobileSheetButton>
                                    ))}
                                </DrawerMenu>
                                <DrawerMenuSeparator />
                            </>
                        ) : null}
                        {menuSheetContent}
                    </div>
                </MobileBottomSheetPortal>
            ) : null}
        </>
    )
}
