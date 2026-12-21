import type { UserSettings } from '@app/common/features/users/types'
import type { SettingsPageId } from './navigation'
import {
    FACEBOOK_REEL_SAVE_TYPES,
    INSTAGRAM_SAVE_TYPES,
    SPECIAL_TAG_TYPE_TO_NAME,
    SPECIAL_TAG_TYPES,
    TIKTOK_SAVE_TYPES,
    YOUTUBE_SHORTS_SAVE_TYPES,
} from '@app/common/features/page-interactions/constants'
import {
    AI_RUNTIME_TASK_LABELS,
    SETTINGS_AI_RUNTIME_TASK_KINDS,
    FACEBOOK_REELS_INTEGRATION_DESCRIPTIONS,
    INSTAGRAM_INTEGRATION_DESCRIPTIONS,
    INSTAGRAM_INTEGRATION_LABELS,
    TIKTOK_INTEGRATION_DESCRIPTIONS,
    X_INTEGRATION_DESCRIPTIONS,
    YOUTUBE_SHORTS_INTEGRATION_DESCRIPTIONS,
} from './constants'
import { getSettingsSearchMatchScore, getSettingsSearchTerms } from './logic'
type SearchText = string | null | undefined | SearchText[]
export interface SettingsSearchItem {
    /** The id of the group or row on the page, which the result scrolls to. */
    id: string
    page: SettingsPageId
    title: string
    text?: SearchText
}
export interface SettingsSearchItemsParams {
    settings: UserSettings
    featureFlagLabels: string[]
    isKindleImportEnabled: boolean
    showBilling: boolean
    showBetaFeatures: boolean
    showInstanceAdmin?: boolean
}
export function getSettingsSearchItems({
    settings,
    featureFlagLabels,
    isKindleImportEnabled,
    showBilling,
    showBetaFeatures,
    showInstanceAdmin,
}: SettingsSearchItemsParams): SettingsSearchItem[] {
    const highlightColors = Array.isArray(
        settings.highlightColors.config.colors,
    )
        ? settings.highlightColors.config.colors
        : Object.values(
              settings.highlightColors.config.colors as Record<
                  number,
                  {
                      id: string
                      label: string
                      value: string
                  }
              >,
          )
    return [
        ...(showInstanceAdmin
            ? ([
                  {
                      id: 'settings-instance-admin',
                      page: 'admin',
                      title: 'Admin',
                      text: 'Instance administration, server updates, backups, diagnostics and performance',
                  },
                  {
                      id: 'settings-instance-ai',
                      page: 'admin',
                      title: 'AI search',
                      text: 'OpenRouter API key, embeddings',
                  },
                  {
                      id: 'settings-instance-sign-in',
                      page: 'admin',
                      title: 'Sign-in providers',
                      text: 'Google, X, Twitter, GitHub, OAuth, login, sign-up, client ID, client secret',
                  },
                  {
                      id: 'settings-instance-storage',
                      page: 'admin',
                      title: 'Advanced storage',
                      text: 'Storage backend, local disk, S3-compatible storage',
                  },
              ] satisfies SettingsSearchItem[])
            : []),
        {
            id: 'settings-hide-scrollbars',
            page: 'appearance',
            title: settings.hideScrollbars.label,
            text: settings.hideScrollbars.description,
        },
        {
            id: 'settings-highlight-colors',
            page: 'appearance',
            title: settings.highlightColors.label,
            text: settings.highlightColors.description,
        },
        ...highlightColors.map(
            (color): SettingsSearchItem => ({
                id: `settings-highlight-color-${color.id}`,
                page: 'appearance',
                title: color.label,
                text: [settings.highlightColors.label, color.value],
            }),
        ),
        {
            id: 'settings-date-format',
            page: 'appearance',
            title: settings.searchResultDateFormat.label,
            text: [
                settings.searchResultDateFormat.description,
                'date format',
                'search result date',
            ],
        },
        {
            id: 'settings-shortcuts',
            page: 'shortcuts',
            title: settings.shortcuts.label,
            text: [
                settings.shortcuts.description,
                'keyboard shortcuts',
                'shortcut bindings',
            ],
        },
        ...settings.shortcuts.actions.map(
            (action): SettingsSearchItem => ({
                id: `settings-shortcut-${action.id}`,
                page: 'shortcuts',
                title: action.label,
                text: [action.description, 'keyboard shortcut'],
            }),
        ),
        {
            id: 'settings-sidebar',
            page: 'in-page',
            title: 'Sidebar',
            text: [
                'trigger position',
                'trigger size',
                'sidebar mode',
                'sidebar width',
                'in-page ui',
            ],
        },
        ...settings.inpageUi
            .filter(
                (item) =>
                    item.id !== 'sidebarTrigger' && item.id !== 'sidebarMode',
            )
            .map(
                (item): SettingsSearchItem => ({
                    id: `settings-inpage-${item.id}`,
                    page: 'in-page',
                    title: item.label,
                    text: [item.description, 'in-page ui'],
                }),
            ),
        {
            id: 'settings-blocklist',
            page: 'in-page',
            title: 'Blocklist',
            text: [
                'block list',
                'blocked websites',
                'Prevent Memex from interacting with certain websites.',
            ],
        },
        {
            id: 'settings-ai-accounts',
            page: 'ai',
            title: 'Your AI subscriptions and API keys',
            text: [
                settings.aiChat.label,
                settings.aiChat.description,
                'linked accounts',
                'openrouter',
                'api key',
                'codex',
                'claude',
                'grok',
            ],
        },
        {
            id: 'settings-ai-runtime',
            page: 'ai',
            title: 'Model Choices',
            text: [
                'ask button',
                'models',
                ...SETTINGS_AI_RUNTIME_TASK_KINDS.map(
                    (kind) => AI_RUNTIME_TASK_LABELS[kind],
                ),
            ],
        },
        {
            id: 'settings-master-prompt',
            page: 'ai',
            title: 'Master prompt',
            text: [settings.aiChat.label, 'instructions'],
        },
        {
            id: 'settings-mcp',
            page: 'mcp',
            title: settings.mcpServer.label,
            text: [
                settings.mcpServer.description,
                'api key',
                'server url',
                'user id',
                'agent integration',
            ],
        },
        {
            id: 'settings-x',
            page: 'integrations',
            title: settings.xIntegration.label,
            text: [
                settings.xIntegration.description,
                'x',
                'twitter',
                'integration',
                'api key',
                'api key secret',
                'access token',
                'access token secret',
                'bearer token',
                ...SPECIAL_TAG_TYPES.flatMap((saveType) => [
                    SPECIAL_TAG_TYPE_TO_NAME[saveType],
                    X_INTEGRATION_DESCRIPTIONS[saveType],
                ]),
            ],
        },
        {
            id: 'settings-instagram',
            page: 'integrations',
            title: settings.instagramIntegration.label,
            text: [
                settings.instagramIntegration.description,
                'instagram',
                'reels',
                'posts',
                'integration',
                ...INSTAGRAM_SAVE_TYPES.flatMap((saveType) => [
                    INSTAGRAM_INTEGRATION_LABELS[saveType],
                    INSTAGRAM_INTEGRATION_DESCRIPTIONS[saveType],
                ]),
            ],
        },
        {
            id: 'settings-tiktok',
            page: 'integrations',
            title: settings.tiktokIntegration.label,
            text: [
                settings.tiktokIntegration.description,
                'tiktok',
                'videos',
                'favourites',
                'integration',
                ...TIKTOK_SAVE_TYPES.flatMap((saveType) => [
                    SPECIAL_TAG_TYPE_TO_NAME[saveType],
                    TIKTOK_INTEGRATION_DESCRIPTIONS[saveType],
                ]),
            ],
        },
        {
            id: 'settings-facebook-reels',
            page: 'integrations',
            title: settings.facebookReelsIntegration.label,
            text: [
                settings.facebookReelsIntegration.description,
                'facebook',
                'reels',
                'videos',
                'save',
                'integration',
                ...FACEBOOK_REEL_SAVE_TYPES.flatMap((saveType) => [
                    SPECIAL_TAG_TYPE_TO_NAME[saveType],
                    FACEBOOK_REELS_INTEGRATION_DESCRIPTIONS[saveType],
                ]),
            ],
        },
        {
            id: 'settings-youtube-shorts',
            page: 'integrations',
            title: settings.youtubeShortsIntegration.label,
            text: [
                settings.youtubeShortsIntegration.description,
                'youtube',
                'shorts',
                'youtube shorts',
                'videos',
                'save',
                'bookmark',
                'like',
                'integration',
                ...YOUTUBE_SHORTS_SAVE_TYPES.flatMap((saveType) => [
                    SPECIAL_TAG_TYPE_TO_NAME[saveType],
                    YOUTUBE_SHORTS_INTEGRATION_DESCRIPTIONS[saveType],
                ]),
            ],
        },
        ...(isKindleImportEnabled
            ? [
                  {
                      id: 'settings-kindle',
                      page: 'integrations',
                      title: 'Kindle',
                      text: [
                          'Kindle import',
                          'Kindle highlights',
                          'Kindle notes',
                          'Kindle books',
                          'Kindle audiobooks',
                          'manual sync',
                          'force resync',
                          'resync',
                      ],
                  } satisfies SettingsSearchItem,
              ]
            : []),
        ...(showBetaFeatures && featureFlagLabels.length > 0
            ? [
                  {
                      id: 'settings-feature-flags',
                      page: 'labs',
                      title: settings.featureFlags.label,
                      text: [
                          settings.featureFlags.description,
                          'experimental features',
                          'flags',
                          featureFlagLabels,
                      ],
                  } satisfies SettingsSearchItem,
              ]
            : []),
        ...(showBilling
            ? [
                  {
                      id: 'settings-plan',
                      page: 'billing',
                      title: 'Plan',
                      text: ['billing', 'subscription', 'credits', 'upgrade'],
                  } satisfies SettingsSearchItem,
              ]
            : []),
        {
            id: 'settings-delete-account',
            page: 'account',
            title: 'Delete account',
            text: [
                settings.deleteAccount?.label,
                settings.deleteAccount?.description,
                'my account',
            ],
        },
        {
            id: 'settings-activity-speed',
            page: 'activity',
            title: 'Search speed',
            text: [
                'search performance',
                'median speed',
                'latency',
                'everyone',
                'activity',
            ],
        },
        {
            id: 'settings-activity-searches',
            page: 'activity',
            title: 'Searches',
            text: ['search count', 'number of searches', 'activity'],
        },
        {
            id: 'settings-activity-recent',
            page: 'activity',
            title: 'Recent searches',
            text: ['search history', 'queries', 'activity'],
        },
        {
            id: 'settings-activity-saved',
            page: 'activity',
            title: 'Saved items',
            text: ['library size', 'percentile', 'everyone', 'activity'],
        },
        {
            id: 'settings-activity-measure',
            page: 'activity',
            title: 'What we measure',
            text: [
                'privacy',
                'telemetry',
                'data collection',
                'country',
                'continent',
                'ip address',
                'retention',
            ],
        },
    ]
}

/** Prefer complete matches. Break score ties by title score, then input order. */
export function searchSettings(
    query: string,
    items: readonly SettingsSearchItem[],
): SettingsSearchItem[] {
    const termCount = getSettingsSearchTerms(query).length
    if (termCount === 0) {
        return []
    }
    const scored = items
        .map((item) => ({
            item,
            score: getSettingsSearchMatchScore([item.title, item.text], query),
            titleScore: getSettingsSearchMatchScore(item.title, query),
        }))
        .filter(({ score }) => score > 0)
    const hasCompleteMatch = scored.some(({ score }) => score === termCount)
    return scored
        .filter(({ score }) => !hasCompleteMatch || score === termCount)
        .sort(
            (first, second) =>
                second.score - first.score ||
                second.titleScore - first.titleScore,
        )
        .map(({ item }) => item)
}
