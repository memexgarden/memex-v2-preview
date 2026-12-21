import {
    Menu,
    MenuGroup,
    MenuItem,
    MenuLinkItem,
    MenuPopup,
} from '@/features/core/ui/coss/menu'
import type { Placement } from '@/features/core/ui/components/overlay'
import Icon from '@/features/icons/icon'
import { ThemePreferenceSwitch } from '@/features/ui-theme/ui/theme-preference-switch'
import type { FC } from 'react'
import { getFeaturebaseHelpUrl } from '@/features/help/utils/featurebase-url'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { getHostedMemexUrl } from '@/utils/memex-url-utils'
import { useLogic } from '@/features/core/logic/use-logic'
import { MemexMenuOverlayLogic } from './memex-menu-overlay-logic'
import {
    AddCreditsView,
    CreditsLine,
    DOWNLOAD_LINKS,
    MemexHelpView,
    MOBILE_HELP_VIEW_HEIGHT,
    MOBILE_HELP_VIEW_WIDTH,
    type MemexMenuProps,
} from './memex-menu-shared'
import {
    CircleHelpIcon,
    LockKeyholeIcon,
    LogOutIcon,
    MessagesSquareIcon,
    SettingsIcon,
} from '@/features/icons'

export interface MemexMenuOverlayProps extends MemexMenuProps {
    isOpen?: boolean
    targetRef?: HTMLElement | null
    placement?: Placement
    offset?: number
    helpMenuLabel?: string
    openChatWithUsInHelpView?: boolean
}
/** The account menu on desktop and in injected UI: a coss Menu, with the help view in a Popover. */
export const MemexMenuOverlay: FC<MemexMenuOverlayProps> = ({
    isOpen = true,
    targetRef,
    placement = 'top-end',
    offset = 10,
    ...contentProps
}) => {
    const {
        onClose,
        onOpenSettings,
        onSelectTheme,
        currentThemePreference,
        privacyUrl = getHostedMemexUrl('/privacy'),
        helpMenuLabel = 'Help Center',
        helpViewWidth = MOBILE_HELP_VIEW_WIDTH,
        helpViewHeight = MOBILE_HELP_VIEW_HEIGHT,
        showChatWithUs = true,
        openChatWithUsInHelpView = false,
        onLogout,
    } = contentProps
    const { logic, state } = useLogic({
        LogicClass: MemexMenuOverlayLogic,
        deps: {
            window,
        },
        inputs: { openChatWithUsInHelpView, onClose },
    })
    const isHelpView = state.view === 'help'
    const isAddCreditsView = state.view === 'add-credits'
    const menuOverlay = useOverlay({
        kind: 'menu',
        isOpen: isOpen && state.view === 'menu',
        targetRef,
        placement,
        offset,
        onClose: logic.dismiss,
    })
    const helpOverlay = useOverlay({
        kind: 'popover',
        isOpen: isOpen && (isHelpView || isAddCreditsView),
        targetRef,
        placement,
        offset,
        onClose: logic.dismiss,
    })
    if (targetRef == null) {
        return null
    }
    if (isAddCreditsView) {
        return (
            <Popover {...helpOverlay.rootProps} modal={false}>
                <PopoverPopup
                    anchor={targetRef}
                    {...helpOverlay.positionProps}
                    portalProps={helpOverlay.portalProps}
                    {...helpOverlay.popupProps}
                    {...helpOverlay.focusProps}
                    initialFocus={false}
                    className={'w-80'}
                >
                    <AddCreditsView onBack={logic.showMenu} />
                </PopoverPopup>
            </Popover>
        )
    }
    if (isHelpView) {
        return (
            <Popover {...helpOverlay.rootProps} modal={false}>
                <PopoverPopup
                    anchor={targetRef}
                    {...helpOverlay.positionProps}
                    portalProps={helpOverlay.portalProps}
                    {...helpOverlay.popupProps}
                    {...helpOverlay.focusProps}
                    initialFocus={false}
                    className={'w-md max-w-full'}
                >
                    {/* A fixed height, not one capped by `--available-height`:
                    Base UI measures the popup once per open and sets that
                    variable to `max-content` while it does, when the lazy help
                    view has not rendered yet. The popup's viewport caps it. */}
                    <div
                        className={
                            'relative flex flex-col min-h-0 w-full h-150'
                        }
                    >
                        <MemexHelpView
                            logic={logic}
                            isHelpLoading={state.isHelpLoading}
                            title={'Help Center'}
                            url={getFeaturebaseHelpUrl({
                                jwtToken:
                                    contentProps.featurebaseJwtToken ??
                                    undefined,
                                theme: contentProps.helpTheme,
                            })}
                            width={helpViewWidth}
                            height={helpViewHeight}
                            fillSheet
                        />
                    </div>
                </PopoverPopup>
            </Popover>
        )
    }
    return (
        <Menu {...menuOverlay.rootProps} modal={false}>
            <MenuPopup
                anchor={targetRef}
                {...menuOverlay.positionProps}
                portalProps={menuOverlay.portalProps}
                {...menuOverlay.popupProps}
                {...menuOverlay.focusProps}
                {...menuOverlay.menuPopupProps}
                className="w-56"
            >
                <div className={'flex flex-col gap-1 px-2 py-1'}>
                    <div className={'flex pb-1'}>
                        {DOWNLOAD_LINKS.map((link) => (
                            <MenuLinkItem
                                key={link.href}
                                href={link.href}
                                target={'_blank'}
                                rel={'noopener noreferrer'}
                                aria-label={link.ariaLabel}
                                title={link.title}
                                className={'flex-1 justify-center'}
                            >
                                <Icon filePath={link.iconSrc} size={16} />
                            </MenuLinkItem>
                        ))}
                    </div>
                    <CreditsLine
                        showAddOnHighlightOnly
                        render={(credits) => (
                            <MenuItem
                                className={'group'}
                                closeOnClick={false}
                                onClick={logic.openAddCredits}
                            >
                                {credits}
                            </MenuItem>
                        )}
                    />
                    <MenuItem onClick={onOpenSettings}>
                        <SettingsIcon className="shrink-0" />
                        Settings
                    </MenuItem>
                    <MenuGroup>
                        <MenuItem closeOnClick={false} onClick={logic.openHelp}>
                            <CircleHelpIcon className="shrink-0" />
                            {helpMenuLabel}
                        </MenuItem>
                        {showChatWithUs && (
                            <MenuItem
                                closeOnClick={!openChatWithUsInHelpView}
                                onClick={logic.openChatWithUs}
                            >
                                <MessagesSquareIcon className="shrink-0" />
                                Chat with us
                            </MenuItem>
                        )}
                        <MenuLinkItem
                            href={privacyUrl}
                            target={'_blank'}
                            rel={'noopener noreferrer'}
                        >
                            <LockKeyholeIcon className="shrink-0" />
                            Privacy Policy
                        </MenuLinkItem>
                    </MenuGroup>
                    {onLogout != null && (
                        <>
                            <MenuItem onClick={() => void onLogout()}>
                                <LogOutIcon className="shrink-0" />
                                Log out
                            </MenuItem>
                        </>
                    )}
                    <div className={'pt-2'}>
                        <ThemePreferenceSwitch
                            value={currentThemePreference}
                            onValueChange={onSelectTheme}
                            size={'sm'}
                            className={'w-full'}
                        />
                    </div>
                </div>
            </MenuPopup>
        </Menu>
    )
}
