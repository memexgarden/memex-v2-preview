import type { IconSource } from '@/features/icons/types'
import {
    BotIcon,
    CommandIcon,
    FlaskConicalIcon,
    GaugeIcon,
    PanelLeftIcon,
    PlugIcon,
    PuzzleIcon,
    SearchIcon,
    SettingsIcon,
    SunIcon,
    UserRoundIcon,
} from '@/features/icons'

export const SETTINGS_PAGE_IDS = [
    'general',
    'appearance',
    'shortcuts',
    'in-page',
    'ai',
    'mcp',
    'integrations',
    'account',
    'billing',
    'activity',
    'labs',
    'admin',
] as const
export type SettingsPageId = (typeof SETTINGS_PAGE_IDS)[number]
export const SETTINGS_PAGE_LABELS: Record<SettingsPageId, string> = {
    general: 'General',
    appearance: 'Appearance',
    shortcuts: 'Keyboard shortcuts',
    'in-page': 'In-page UI',
    ai: 'AI Models',
    mcp: 'MCP server',
    integrations: 'Integrations',
    account: 'Account',
    billing: 'Billing',
    activity: 'Search & activity',
    labs: 'Beta Features',
    admin: 'Admin',
}
export const SETTINGS_PAGE_ICONS: Record<SettingsPageId, IconSource> = {
    general: SettingsIcon,
    appearance: SunIcon,
    shortcuts: CommandIcon,
    'in-page': PanelLeftIcon,
    ai: BotIcon,
    mcp: PuzzleIcon,
    integrations: PlugIcon,
    account: UserRoundIcon,
    billing: GaugeIcon,
    activity: SearchIcon,
    labs: FlaskConicalIcon,
    admin: SettingsIcon,
}
export interface SettingsNavGroup {
    heading?: string
    pages: readonly SettingsPageId[]
}
const SETTINGS_NAV_GROUPS: readonly SettingsNavGroup[] = [
    {
        pages: ['general', 'appearance', 'shortcuts', 'in-page'],
    },
    {
        heading: 'AI',
        pages: ['ai', 'mcp'],
    },
    {
        heading: 'Connections',
        pages: ['integrations'],
    },
    {
        heading: 'Account',
        pages: ['account', 'billing', 'activity'],
    },
    {
        pages: ['labs'],
    },
    {
        pages: ['admin'],
    },
]
/** A page is visible only when at least one search item, one per section, lives on it. */
export function getVisibleSettingsNavGroups(
    items: readonly { page: SettingsPageId }[],
): SettingsNavGroup[] {
    const pagesWithContent = new Set(items.map((item) => item.page))
    return SETTINGS_NAV_GROUPS.map((group) => ({
        ...group,
        pages: group.pages.filter((page) => pagesWithContent.has(page)),
    })).filter((group) => group.pages.length > 0)
}
