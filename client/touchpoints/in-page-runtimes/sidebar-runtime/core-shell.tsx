import { useLogic } from '@/features/core/logic/use-logic'
import {
    PhoneShellBars,
    type PhoneShellActionConfig,
} from '@/features/in-page-ui/phone-shell/ui/bars'
import type { PhoneShellActionId } from '@/features/in-page-ui/phone-shell/types'
import type { MobilePageHelperSidebarOpener } from '@/features/in-page-ui/page-helper/types'
import {
    BotIcon,
    CommentIcon,
    HashIcon,
    HeartIcon,
    SearchIcon,
} from '@/features/icons'
import {
    MobileInPageUiLogic,
    type MobileCoreChromeStateSource,
} from './mobile-in-page-ui-logic'
import { reservePageHeaderSpace } from './page-header-space'
import { postMobileBridgeMessage } from './runtime-globals'

export interface SidebarRuntimeCoreShellProps {
    initialSavedUrl?: string
    chromeStateSource?: MobileCoreChromeStateSource
    /** Every action except Back opens the sidebar view. */
    sidebar: MobilePageHelperSidebarOpener
}

const IN_APP_BROWSER_ACTION_IDS: PhoneShellActionId[] = [
    'ask',
    'notes',
    'search',
    'tags',
    'savePage',
]

function normalizeComparableUrl(value: string | undefined): string | null {
    if (!value) {
        return null
    }
    try {
        const parsed = new URL(value, window.location.href)
        parsed.hash = ''
        return parsed.toString().replace(/\/$/, '')
    } catch {
        return value.trim().replace(/#.*$/, '').replace(/\/$/, '') || null
    }
}

/**
 * The phone page chrome of the page helper, drawn by the shared phone frame's
 * bars: glass top bar (Back, title pill, "…") and glass bottom bar (AI, Notes,
 * Search, Tags, Save). Every action except Back opens the trusted sidebar view,
 * which runs it inside the bottom sheet.
 */
export function SidebarRuntimeCoreShell(props: SidebarRuntimeCoreShellProps) {
    const { logic: navigationLogic, state: navigationState } = useLogic({
        LogicClass: MobileInPageUiLogic,
        deps: {
            browserWindow: window,
            chromeStateSource: props.chromeStateSource,
        },
        inputs: {
            initialSavedUrl: props.initialSavedUrl,
            postMobileBridgeMessage,
            sidebar: props.sidebar,
        },
    })
    const isPageSaved =
        navigationState.pushedIsSaved ??
        (normalizeComparableUrl(navigationState.savedUrl) != null &&
            normalizeComparableUrl(navigationState.savedUrl) ===
                normalizeComparableUrl(navigationState.navigationState.url))
    const title =
        navigationState.pushedTitle || navigationState.documentTitle || null

    const actionConfigs: Partial<
        Record<PhoneShellActionId, PhoneShellActionConfig>
    > = {
        ask: {
            icon: BotIcon,
            label: 'Ask',
            onClick: navigationLogic.openAskAi,
        },
        notes: {
            icon: CommentIcon,
            label: 'Notes',
            onClick: navigationLogic.openNotes,
        },
        search: {
            icon: SearchIcon,
            label: 'Search',
            onClick: navigationLogic.openSearch,
        },
        tags: {
            icon: HashIcon,
            label: 'Tags',
            ariaLabel: 'Add Tags',
            onClick: navigationLogic.openTags,
        },
        savePage: {
            icon: HeartIcon,
            iconFilled: isPageSaved,
            label: isPageSaved ? 'Saved' : 'Save',
            ariaLabel: isPageSaved ? 'Saved' : 'Save Page',
            onClick: navigationLogic.savePage,
        },
    }

    return (
        <PhoneShellBars
            topBarRef={reservePageHeaderSpace}
            adapter={{
                title,
                canGoBack: true,
                onBack: navigationLogic.navigateBack,
                actionIds: IN_APP_BROWSER_ACTION_IDS,
                barsPlacement: 'shell',
            }}
            actionConfigs={actionConfigs}
            onToggleMenuSheet={navigationLogic.openMenu}
        />
    )
}
