import { Button } from '@/features/core/ui/coss/button'
import { DrawerMenu, DrawerMenuGroup } from '@/features/core/ui/coss/drawer'
import { MobileSheetButton } from '@/features/mobile-bottom-sheet/ui/sheet-button'
import Icon from '@/features/icons/icon'
import { ThemePreferenceSwitch } from '@/features/ui-theme/ui/theme-preference-switch'
import type { FC } from 'react'
import {
    getFeaturebaseFeedbackUrl,
    getFeaturebaseHelpUrl,
} from '@/features/help/utils/featurebase-url'
import { getHostedMemexUrl } from '@/utils/memex-url-utils'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    MemexMenuOverlayLogic,
    type MemexMenuOverlayView,
} from './memex-menu-overlay-logic'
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

export interface MemexMenuContentProps extends MemexMenuProps {
    onViewChange?: (view: MemexMenuOverlayView) => void
}
/** The account menu in a mobile sheet: thumb-sized rows, with the help view in place. */
export const MemexMenuContent: FC<MemexMenuContentProps> = ({
    onClose,
    onOpenSettings,
    onSelectTheme,
    currentThemePreference,
    featurebaseJwtToken,
    helpTheme,
    privacyUrl = getHostedMemexUrl('/privacy'),
    helpViewWidth = MOBILE_HELP_VIEW_WIDTH,
    helpViewHeight = MOBILE_HELP_VIEW_HEIGHT,
    showChatWithUs = true,
    onLogout,
    onViewChange,
}) => {
    const { logic, state } = useLogic({
        LogicClass: MemexMenuOverlayLogic,
        deps: {
            window,
        },
        inputs: { openChatWithUsInHelpView: true, onClose, onViewChange },
    })
    if (state.view === 'add-credits') {
        return <AddCreditsView onBack={logic.showMenu} pinActionsToBottom />
    }
    if (state.view === 'help' || state.view === 'feedback') {
        return (
            <MemexHelpView
                logic={logic}
                isHelpLoading={state.isHelpLoading}
                title={
                    state.view === 'feedback'
                        ? 'Report Bugs & Features'
                        : 'Chat with us'
                }
                url={
                    state.view === 'feedback'
                        ? getFeaturebaseFeedbackUrl({
                              jwtToken: featurebaseJwtToken,
                          })
                        : getFeaturebaseHelpUrl({
                              jwtToken: featurebaseJwtToken ?? undefined,
                              theme: helpTheme,
                          })
                }
                width={helpViewWidth}
                height={helpViewHeight}
                fillSheet
            />
        )
    }
    return (
        <DrawerMenu>
            <DownloadLinks />
            <CreditsLine
                render={(credits) => (
                    <MobileSheetButton onClick={logic.openAddCredits}>
                        {credits}
                    </MobileSheetButton>
                )}
            />
            <MobileSheetButton
                onClick={() => {
                    onOpenSettings()
                    onClose()
                }}
            >
                <SettingsIcon size={20} className="shrink-0" />
                Settings
            </MobileSheetButton>
            <DrawerMenuGroup>
                <MobileSheetButton onClick={logic.openFeedback}>
                    <CircleHelpIcon size={20} className="shrink-0" />
                    Report Bugs & Features
                </MobileSheetButton>
                {showChatWithUs && (
                    <MobileSheetButton onClick={logic.openHelp}>
                        <MessagesSquareIcon size={20} className="shrink-0" />
                        Chat with us
                    </MobileSheetButton>
                )}
                <MobileSheetButton
                    render={
                        <a
                            href={privacyUrl}
                            target={'_blank'}
                            rel={'noopener noreferrer'}
                            aria-label="Privacy Policy"
                        />
                    }
                    onClick={onClose}
                >
                    <LockKeyholeIcon size={20} className="shrink-0" />
                    Privacy Policy
                </MobileSheetButton>
            </DrawerMenuGroup>
            {onLogout != null && (
                <>
                    <MobileSheetButton
                        onClick={() => {
                            void onLogout()
                            onClose()
                        }}
                    >
                        <LogOutIcon size={20} className="shrink-0" />
                        Log out
                    </MobileSheetButton>
                </>
            )}
            <div className={'px-2 pt-3 pb-1'}>
                <ThemePreferenceSwitch
                    value={currentThemePreference}
                    onValueChange={onSelectTheme}
                    size={'lg'}
                    className={'w-full'}
                />
            </div>
        </DrawerMenu>
    )
}
/** The app and plugin downloads in the mobile sheet, a row of icon links above the menu rows. */
function DownloadLinks() {
    return (
        <div className={'flex items-center justify-between px-1 pb-3'}>
            {DOWNLOAD_LINKS.map((link) => (
                <Button
                    key={link.href}
                    variant="ghost"
                    size="icon-xl"
                    render={
                        <a
                            href={link.href}
                            target={'_blank'}
                            rel={'noopener noreferrer'}
                            aria-label={link.ariaLabel}
                        />
                    }
                    aria-label={link.ariaLabel}
                    title={link.title}
                >
                    <Icon filePath={link.iconSrc} size={26} />
                </Button>
            ))}
        </div>
    )
}
