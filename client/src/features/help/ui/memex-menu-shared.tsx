import { Badge } from '@/features/core/ui/coss/badge'
import {
    formatCredits,
    getTotalUsageBalanceMicros,
} from '@app/common/features/entitlements/utils/usage-balance'
import type { ReactElement, ReactNode } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    ANDROID_PLAY_STORE_URL,
    CHROME_WEBSTORE_DOWNLOAD_URL,
    IOS_APP_STORE_URL,
} from '@/features/onboarding/download-target'
import { useUIContext } from '@/ui-scripts/context-provider'
import type { UIThemePreference } from '@/utils/ui-theme-bootstrap'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'
import { memexGithubUrl } from '@app/common/features/memex-services/github'
// Inline, so the menu loads no file when it opens.
import appleIcon from '@/files/icons/apple_logo.svg?inline'
import chromeIcon from '@/files/icons/chrome-monochrome.svg?inline'
import claudeIcon from '@/files/icons/claude.svg?inline'
import obsidianIcon from '@/files/icons/obsidian-monochrome.svg?inline'
import openAiIcon from '@/files/icons/openAIicon.svg?inline'
import playStoreIcon from '@/files/icons/play-store-monochrome.svg?inline'
import { CoinsIcon } from '@/features/icons'

// What the desktop popup (`memex-menu-overlay.tsx`) and the phone sheet
// (`memex-menu-content.tsx`) both use. Each of them loads on its own, so
// nothing that only one of them renders belongs here.

// The views behind a menu row load when they are opened, not with the menu.
export const AddCreditsView = lazySurface(
    async () =>
        (await import('@/features/entitlements/ui/add-credits')).AddCreditsView,
)
export const MemexHelpView = lazySurface(
    async () => (await import('./memex-help-view')).MemexHelpView,
)
const CODEX_PLUGIN_DOWNLOAD_URL = memexGithubUrl(
    'memex-codex',
    '/raw/main/memex-codex.zip',
)
const CLAUDE_PLUGIN_DOWNLOAD_URL = memexGithubUrl(
    'memex-claude',
    '/releases/latest/download/memex-claude.zip',
)
const OBSIDIAN_PLUGIN_DOWNLOAD_URL = memexGithubUrl(
    'memex-obsidian',
    '/raw/main/memex-obsidian.zip',
)
export const MOBILE_HELP_VIEW_WIDTH = 'min(92vw, 430px)'
export const MOBILE_HELP_VIEW_HEIGHT = 'min(85vh, 760px)'
export const DOWNLOAD_LINKS: {
    href: string
    iconSrc: string
    ariaLabel: string
    title: string
}[] = [
    {
        href: CHROME_WEBSTORE_DOWNLOAD_URL,
        iconSrc: chromeIcon,
        ariaLabel: 'Install Memex extension from Chrome Web Store',
        title: 'Install Chrome extension',
    },
    {
        href: IOS_APP_STORE_URL,
        iconSrc: appleIcon,
        ariaLabel: 'Download Memex app from iOS App Store',
        title: 'Download for iOS',
    },
    {
        href: ANDROID_PLAY_STORE_URL,
        iconSrc: playStoreIcon,
        ariaLabel: 'Download Memex app from Google Play',
        title: 'Download for Android',
    },
    {
        href: OBSIDIAN_PLUGIN_DOWNLOAD_URL,
        iconSrc: obsidianIcon,
        ariaLabel: 'Download Memex Obsidian plugin from GitHub',
        title: 'Download Obsidian plugin',
    },
    {
        href: CODEX_PLUGIN_DOWNLOAD_URL,
        iconSrc: openAiIcon,
        ariaLabel: 'Download Memex Codex plugin from GitHub',
        title: 'Download Codex plugin',
    },
    {
        href: CLAUDE_PLUGIN_DOWNLOAD_URL,
        iconSrc: claudeIcon,
        ariaLabel: 'Download Memex Claude plugin from GitHub',
        title: 'Download Claude plugin',
    },
]
export interface MemexMenuProps {
    onClose: () => void
    onOpenSettings: () => void
    onSelectTheme: (option: UIThemePreference) => void
    currentThemePreference: UIThemePreference
    featurebaseJwtToken?: string | null
    helpTheme?: 'dark' | 'light'
    privacyUrl?: string
    helpViewWidth?: string
    helpViewHeight?: string
    showChatWithUs?: boolean
    onLogout?: () => void | Promise<void>
}
/** The credit balance row, rendered by the caller's menu part; nothing while entitlements load. */
export function CreditsLine(props: {
    /** Desktop menus show "Add" only on the highlighted row; touch sheets always show it. */
    showAddOnHighlightOnly?: boolean
    render: (credits: ReactNode) => ReactElement
}) {
    const { globalLogic } = useUIContext()
    const globalState = useLogicState(globalLogic)
    const userEntitlements = globalState.user?.entitlements ?? null
    if (userEntitlements == null) {
        return null
    }
    return props.render(
        <>
            <CoinsIcon />
            <span>
                {formatCredits(getTotalUsageBalanceMicros(userEntitlements))}{' '}
                credits
            </span>
            <Badge
                variant={'secondary'}
                size={props.showAddOnHighlightOnly ? 'default' : 'lg'}
                aria-hidden={'true'}
                className={cn(
                    'ms-auto',
                    props.showAddOnHighlightOnly &&
                        'invisible group-data-highlighted:visible',
                )}
            >
                Add
            </Badge>
        </>,
    )
}
