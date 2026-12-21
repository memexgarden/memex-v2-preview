import type { DBDocument } from '../../storage/types'
import { FEATURE_FLAGS_SETTINGS_ID } from '@app/common/features/feature-flags/types'
import type { UsageEntitlement } from '@app/common/features/entitlements/types'
import type { OnboardingPathDoc } from '../onboarding/types'
import {
    FACEBOOK_REEL_SAVE_TYPES,
    INSTAGRAM_SAVE_TYPES,
    TIKTOK_SAVE_TYPES,
    YOUTUBE_SHORTS_SAVE_TYPES,
} from '@app/common/features/content-tags/types'
import type { ResultTemplatesConfig } from '@app/common/features/result-templates/types'
import type { McpConnectedProviders } from './mcp-connections'
import type { PublicUserProfile } from './cloud-functions/types'
import type { LibraryResourceSnapshot } from '../library-resources/types'
import type {
    FirestoreMigrationExecutionState,
    FirestoreMigrationState,
} from './firestore-migration-types'
import type {
    AIChatConfig,
    BlocklistConfig,
    FacebookReelsIntegrationConfig,
    FeatureFlagsConfig,
    HighlightColorsConfig,
    HighlightColorsLocalConfig,
    InpageUiConfig,
    InstagramIntegrationConfig,
    KindleImportConfig,
    SearchResultDateFormatConfig,
    SettingsId,
    SharedSettingsConfig,
    SharedUIData,
    ShortcutActionConfig,
    ShortcutActionId,
    SidebarModeLocalConfig,
    TikTokIntegrationConfig,
    XIntegrationConfig,
    YoutubeShortsIntegrationConfig,
} from './settings-config-types'

export type * from './firestore-migration-types'
export type * from './settings-config-types'

export interface UserDoc extends DBDocument {
    email: string
    name: string | null
    bio?: string | null
    memexHandle?: string | null
    socialLinks?: UserProfileSocialLinks
    picture: string | null
    featurebaseJwtToken: string
    featurebaseSignedUp?: boolean
    betaChannel?: boolean
    isAdmin?: boolean
    twitterUserId?: string | null
    twitterHandle?: string | null
    twitterProfile?: UserTwitterProfileMetadata
    isTwitterBotPlaceholder?: boolean
    likelyTimeZone?: string | null
    likelyTimeZoneSource?: string | null
    signupIpAddress?: string | null
    signupIpAddressSource?: string | null
    settings?: UserSettings
    entitlements?: UsageEntitlement
    onboardingPath?: OnboardingPathDoc
}

export interface PageUserProfile {
    userId: string
    updated_at: number
    name?: string | null
    bio?: string | null
    memexHandle?: string | null
    socialLinks?: UserProfileSocialLinks
    twitterUserId?: string | null
    twitterHandle?: string | null
    twitterProfile?: UserTwitterProfileMetadata
    entitlements: UsageEntitlement | null
    settings?: UserSettings
    featurebaseJwtToken?: string | null
    featurebaseSignedUp?: boolean
    betaChannel?: boolean
    isAdmin?: boolean
    likelyTimeZone?: string | null
    likelyTimeZoneSource?: string | null
    signupIpAddress?: string | null
    signupIpAddressSource?: string | null
    onboardingPath?: OnboardingPathDoc
}

/** The signed-in user's boot data, read in one call. */
export interface CurrentUserBootBundle {
    userId: string
    /** Null for a new user whose profile row does not exist yet. */
    profile: PageUserProfile | null
    publicProfile: PublicUserProfile | null
    libraryResources: LibraryResourceSnapshot
}

export interface UserTwitterProfileMetadata {
    handle: string | null
    displayName: string | null
    userId: string | null
    bio: string | null
    profilePictureUrl: string | null
    profileBannerUrl?: string | null
}

export interface UserProfileSocialLinks {
    website: string | null
    facebook: string | null
    reddit: string | null
    tiktok: string | null
    instagram: string | null
    substack: string | null
    youtube?: string | null
    other: string[]
}

export const DEFAULT_USER_PROFILE_SOCIAL_LINKS: UserProfileSocialLinks = {
    website: null,
    facebook: null,
    reddit: null,
    tiktok: null,
    instagram: null,
    substack: null,
    youtube: null,
    other: [],
}

export const DEFAULT_ACTION_RIBBON_ORDER = [
    'more',
    'hide',
    'settings',
    'blockSite',
    'notes',
    'transcript',
    'ask',
    'search',
    'addTags',
    'savePage',
] as const

export type ActionRibbonItemId = (typeof DEFAULT_ACTION_RIBBON_ORDER)[number]

export type SidebarTriggerLocalConfig = {
    position: 'top' | 'bottom'
    size: 'small' | 'medium' | 'large'
    actionRibbonOrder?: ActionRibbonItemId[]
}

export interface UserSettings {
    shortcuts: SettingsId &
        SharedUIData & { config: SharedSettingsConfig & BlocklistConfig } & {
            actions: (SharedUIData & {
                id: ShortcutActionId
                config: SharedSettingsConfig & ShortcutActionConfig
            })[]
        }
    highlightColors: SettingsId &
        SharedUIData & {
            config: HighlightColorsConfig
            localConfig: HighlightColorsLocalConfig
        }
    searchResultDateFormat: SettingsId &
        SharedUIData & {
            config: SearchResultDateFormatConfig
        }
    hideScrollbars: SettingsId & SharedUIData & { config: SharedSettingsConfig }
    xIntegration: SettingsId &
        SharedUIData & {
            config: XIntegrationConfig
        }
    instagramIntegration: SettingsId &
        SharedUIData & {
            config: InstagramIntegrationConfig
        }
    tiktokIntegration: SettingsId &
        SharedUIData & {
            config: TikTokIntegrationConfig
        }
    facebookReelsIntegration: SettingsId &
        SharedUIData & {
            config: FacebookReelsIntegrationConfig
        }
    youtubeShortsIntegration: SettingsId &
        SharedUIData & {
            config: YoutubeShortsIntegrationConfig
        }
    aiChat: SettingsId &
        SharedUIData & {
            config: AIChatConfig
        }
    featureFlags: SettingsId &
        SharedUIData & {
            config: FeatureFlagsConfig
        }
    kindleImport: SettingsId &
        SharedUIData & {
            config: KindleImportConfig
        }
    resultTemplates: SettingsId &
        SharedUIData & {
            config: ResultTemplatesConfig
        }
    inpageUi: (SettingsId &
        SharedUIData & {
            config?: InpageUiConfig
            localConfig?: SidebarTriggerLocalConfig | SidebarModeLocalConfig
        })[]
    mcpServer: SettingsId &
        SharedUIData & {
            config: {
                apiKey: string
            }
        }
    mobileApp: SettingsId &
        SharedUIData & {
            config: {
                lastSeenAt: string | null
            }
        }
    mcpConnected?: McpConnectedProviders
    deleteAccount?: SettingsId & SharedUIData
    legacyFirebaseUid?: string
    firestoreMigrationV1?: FirestoreMigrationState
    firestoreMigrationV1Execution?: FirestoreMigrationExecutionState
}

export const DEFAULT_HIGHLIGHT_COLORS = {
    1: { id: '1', label: 'Yellow', value: '#FDFF95' },
    2: { id: '2', label: 'Green', value: '#A7FBB2' },
    3: { id: '3', label: 'Blue', value: '#A7E8FF' },
    4: { id: '4', label: 'Pink', value: '#FFB7F2' },
}

export const DEFAULT_SEARCH_RESULT_DATE_SHORT_FORMAT = 'mmm dd'
export const DEFAULT_SEARCH_RESULT_DATE_LONG_FORMAT = 'mmm dd, yyyy'
export const SETTINGS_CONFIG: UserSettings = {
    shortcuts: {
        id: 'shortcutsBinding',
        label: 'Keyboard shortcut bindings',
        description: 'Set keyboard shortcuts.',
        config: {
            enabled: true,
            blocklist: [],
        },
        actions: [
            {
                id: 'savePage',
                label: 'Save page',
                description: 'Save the current page to Memex.',
                config: {
                    enabled: true,
                    shortcut: ['alt', 's'],
                },
            },
            {
                id: 'createHighlight',
                label: 'Create highlight',
                description:
                    'Create a new highlight, or toggle the highlight tooltip when no text is selected.',
                config: {
                    enabled: true,
                    shortcut: ['alt', 'h'],
                },
            },
            {
                id: 'createAnnotation',
                label: 'Create Annotation',
                description: 'Add note to selected text',
                config: {
                    enabled: true,
                    shortcut: ['alt', 'a'],
                },
            },
            {
                id: 'addTag',
                label: 'Add tag',
                description: 'Tag the current page.',
                config: {
                    enabled: true,
                    shortcut: ['alt', 't'],
                },
            },
            {
                id: 'askAi',
                label: 'Ask AI',
                description: 'Open the AI chat to ask a question.',
                config: {
                    enabled: true,
                    shortcut: ['alt', 'k'],
                },
            },
            {
                id: 'search',
                label: 'Search',
                description: 'Open search inside the sidebar.',
                config: {
                    enabled: true,
                    shortcut: ['alt', 'f'],
                },
            },
            {
                id: 'showNotes',
                label: 'Show notes',
                description: 'Show notes in the sidebar.',
                config: {
                    enabled: true,
                    shortcut: ['alt', 'n'],
                },
            },
            {
                id: 'showTranscript',
                label: 'Show transcript',
                description: 'Show the transcript for a video result.',
                config: {
                    enabled: true,
                    shortcut: ['alt', 'g'],
                },
            },
            {
                id: 'toggleAudioRecording',
                label: 'Start or stop recording',
                description:
                    'Record into the focused editor. Hold Shift when starting or stopping to enable cleanup.',
                config: {
                    enabled: true,
                    shortcut: ['alt', 'r'],
                },
            },
        ],
    },
    highlightColors: {
        id: 'highlightColors',
        label: 'Highlight colors',
        description: 'Choose highlight colors.',
        config: {
            colors: DEFAULT_HIGHLIGHT_COLORS,
        },
        localConfig: {
            defaultColor: 1,
        },
    },
    searchResultDateFormat: {
        id: 'searchResultDateFormat',
        label: 'Search result date format',
        description: 'Set older-result date format.',
        config: {
            shortDatePattern: DEFAULT_SEARCH_RESULT_DATE_SHORT_FORMAT,
            longDatePattern: DEFAULT_SEARCH_RESULT_DATE_LONG_FORMAT,
        },
    },
    hideScrollbars: {
        id: 'hideScrollbars',
        label: 'Hide scrollbars',
        description: 'Hide scrollbars everywhere. Scrolling still works.',
        config: { enabled: false },
    },
    xIntegration: {
        id: 'xIntegration',
        label: 'X Integration',
        description:
            'X posts, bookmarks, likes, retweets, followers and followings',
        config: {
            enabled: true,
            enabledSaveTypes: ['like', 'retweet', 'bookmark'],
        },
    },
    instagramIntegration: {
        id: 'instagramIntegration',
        label: 'Instagram Integration',
        description: 'Choose Instagram posts to save.',
        config: {
            enabledSaveTypes: [...INSTAGRAM_SAVE_TYPES],
        },
    },
    tiktokIntegration: {
        id: 'tiktokIntegration',
        label: 'TikTok Integration',
        description: 'Choose TikTok videos to save.',
        config: {
            enabledSaveTypes: [...TIKTOK_SAVE_TYPES],
        },
    },
    facebookReelsIntegration: {
        id: 'facebookReelsIntegration',
        label: 'Facebook Reels Integration',
        description: 'Choose Facebook Reels to save.',
        config: {
            enabledSaveTypes: [...FACEBOOK_REEL_SAVE_TYPES],
        },
    },
    youtubeShortsIntegration: {
        id: 'youtubeShortsIntegration',
        label: 'YouTube Shorts Integration',
        description: 'Choose YouTube Shorts to save.',
        config: {
            enabledSaveTypes: [...YOUTUBE_SHORTS_SAVE_TYPES],
        },
    },
    aiChat: {
        id: 'aiChat',
        label: 'AI chat',
        description: 'Credits, API key, and master prompt.',
        config: {
            openRouterApiKey: '',
            openRouterApiKeyStatus: null,
            masterPrompt: '',
            selectedModels: [],
            selectedModelsMode: 'default',
            selectedModelId: null,
            selectedModelSource: null,
            selectedThinkingLevel: null,
            selectedSpeed: null,
            includeWebResults: true,
            favoriteModelIds: [],
            externalAgentLaunchPreference: null,
            aiProviderConnections: [],
            providerRuntime: {
                connectionId: null,
                connections: {},
            },
            default_models: {
                chat: null,
            },
            default_thinking_levels: {
                chat: 'auto',
            },
        },
    },
    featureFlags: {
        id: FEATURE_FLAGS_SETTINGS_ID,
        label: 'Feature flags',
        description: 'Manage experimental features.',
        config: {},
    },
    kindleImport: {
        id: 'kindleImport',
        label: 'Kindle import',
        description: 'Choose Kindle content to sync.',
        config: {
            enabled: false,
            syncsPerDay: 4,
            marketplaceDomain: 'amazon.com',
            lastSyncAt: null,
            status: 'pristine',
            errorMessage: null,
        },
    },
    resultTemplates: {
        id: 'resultTemplates',
        label: 'Result templates',
        description: 'Customize copied and dragged result content.',
        config: {
            templates: {},
        },
    },
    inpageUi: [
        {
            id: 'sidebarTrigger',
            label: 'Sidebar trigger',
            description: 'Configure sidebar trigger.',
            config: {
                enabled: true,
                blocklist: [],
            },
            localConfig: {
                position: 'bottom',
                size: 'medium',
                actionRibbonOrder: [...DEFAULT_ACTION_RIBBON_ORDER],
            },
        },
        {
            id: 'highlightTooltip',
            label: 'Highlight Tooltip',
            description: 'Show the highlight tooltip when selecting text.',
            config: {
                enabled: true,
                blocklist: [],
            },
        },
        {
            id: 'sidebarMode',
            label: 'Sidebar mode',
            description: 'Configure sidebar mode and width.',
            localConfig: {
                // mode: 'overlay',
                sidebarWidth: 400,
            },
        },
    ],
    mcpServer: {
        id: 'mcpServer',
        label: 'MCP server',
        description: 'Connect AI agents.',
        config: {
            apiKey: '',
        },
    },
    mobileApp: {
        id: 'mobileApp',
        label: 'Mobile app',
        description: 'When the Memex mobile app was last used.',
        config: {
            lastSeenAt: null,
        },
    },
    deleteAccount: {
        id: 'deleteAccount',
        label: 'Delete account',
        description: 'Delete account and all data. Not reversible.',
    },
} satisfies UserSettings
