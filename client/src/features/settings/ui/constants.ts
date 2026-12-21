import type {
    FacebookReelSaveType,
    InstagramSaveType,
    TikTokSaveType,
    TwitterSaveType,
    YoutubeShortsSaveType,
} from '@app/common/features/page-interactions/constants'
import type { IconKeys } from '@/features/icons/types'
import type {
    AiProviderConnectionSummary,
    AiRuntimeProvider,
    AiRuntimeTaskKind,
} from '@app/common/features/ai-runtime'
import type { X_OWN_KEY_REQUIRED_FIELDS } from '@app/common/features/twitter/x-developer-credentials'
import type { XSyncImportFeed } from '@app/common/features/x-sync/types'
export const X_INTEGRATION_DESCRIPTIONS: Record<TwitterSaveType, string> = {
    like: 'Save tweets you like on X.',
    retweet: 'Save tweets you retweet on X.',
    bookmark: 'Save tweets you bookmark on X.',
    post: 'Save your own posts and quotes from X.',
    following:
        'Save and tag the accounts you follow. Needs your own X keys and a finished import.',
    follower:
        'Save and tag your followers. Needs your own X keys and a finished import.',
}
// Saved by the extension when you click the button on X, so they need no own
// X keys.
export const X_IN_FEED_SAVE_TYPES: readonly TwitterSaveType[] = [
    'like',
    'retweet',
    'bookmark',
]
// Saved through full sync only, so they need own X keys.
export const X_PEOPLE_SAVE_TYPE_ROWS: readonly {
    saveType: TwitterSaveType
    title: string
    description: string
}[] = [
    {
        saveType: 'follower',
        title: 'Followers',
        description: 'People who follow you',
    },
    {
        saveType: 'following',
        title: 'Followings',
        description: 'People you follow',
    },
]
// Shown without the X sync flag, when only the extension saves from X.
export const X_INTEGRATION_EXTENSION_DESCRIPTION =
    'X bookmarks, likes and retweets'
export const X_EXTENSION_REQUIRED_NOTICE =
    'You need the browser extension to save, like and retweet items from your feed'
export const X_FULL_SYNC_LABEL = 'Full sync + 50% cheaper'
export const X_FULL_SYNC_DESCRIPTION =
    'Sync new bookmarks, retweets, likes, follows made on mobile, and new followers - using your own keys'
export const X_FULL_SYNC_NOTICE_TITLE = 'Turn on full sync first'
export const X_FULL_SYNC_NOTICE_DESCRIPTION = `Followers and followings come from X itself, so they need your own X API keys. Turn on "${X_FULL_SYNC_LABEL}" and add your keys.`
export const X_SYNC_IMPORT_FEED_LABELS: Record<XSyncImportFeed, string> = {
    bookmark: 'Bookmarks',
    like: 'Likes',
    post: 'Posts and retweets',
    following: 'Following',
    follower: 'Followers',
}
export const TIKTOK_INTEGRATION_DESCRIPTIONS: Record<TikTokSaveType, string> = {
    like: 'Save videos you like on TikTok and tag them Like.',
    bookmark: 'Save videos you bookmark on TikTok and tag them Bookmark.',
}
export const FACEBOOK_REELS_INTEGRATION_DESCRIPTIONS: Record<
    FacebookReelSaveType,
    string
> = {
    like: 'Save Reels you like on Facebook and tag them Like.',
    bookmark: 'Save Reels you save on Facebook and tag them Bookmark.',
}
export const YOUTUBE_SHORTS_INTEGRATION_DESCRIPTIONS: Record<
    YoutubeShortsSaveType,
    string
> = {
    like: 'Save Shorts you like on YouTube and tag them Like.',
    bookmark: 'Save Shorts you bookmark on YouTube and tag them Bookmark.',
}
export const X_DEVELOPER_CREDENTIAL_CONFIG: Record<
    (typeof X_OWN_KEY_REQUIRED_FIELDS)[number],
    {
        label: string
        placeholder: string
    }
> = {
    apiKey: {
        label: 'API Key',
        placeholder: 'Consumer Key',
    },
    apiKeySecret: {
        label: 'API Key Secret',
        placeholder: 'Consumer Secret',
    },
    accessToken: {
        label: 'Access Token',
        placeholder: 'OAuth 1.0a token',
    },
    accessTokenSecret: {
        label: 'Access Token Secret',
        placeholder: 'OAuth 1.0a token secret',
    },
}
export const INSTAGRAM_INTEGRATION_LABELS: Record<InstagramSaveType, string> = {
    like: 'Like',
    repost: 'Repost',
    share: 'Share',
    save: 'Save',
}
export const INSTAGRAM_INTEGRATION_DESCRIPTIONS: Record<
    InstagramSaveType,
    string
> = {
    like: 'Save Instagram posts and reels you like.',
    repost: 'Save Instagram posts and reels you repost.',
    share: 'Save Instagram posts and reels you share.',
    save: 'Save Instagram posts and reels you save.',
}
export const AI_RUNTIME_PROVIDER_LABELS: Record<
    AiProviderConnectionSummary['provider'],
    string
> = {
    codex: 'OpenAI Codex',
    claude: 'Claude',
    grok: 'Grok',
    muse: 'Muse Code',
    kimi: 'Kimi',
    qwen: 'Qwen',
    openrouter: 'OpenRouter',
}
export const AI_RUNTIME_PROVIDER_ICONS: Record<
    AiRuntimeProvider | 'openrouter',
    IconKeys
> = {
    codex: 'appChatgpt',
    claude: 'claude',
    grok: 'aiProviderXAi',
    muse: 'aiProviderMetaLlama',
    kimi: 'aiProviderMoonshotai',
    qwen: 'aiProviderQwen',
    openrouter: 'openrouter',
}
/**
 * Full-colour provider logos for the model selects. `invertInDark` marks a
 * black brand asset that needs inverting on the dark theme.
 */
export const AI_RUNTIME_PROVIDER_COLOR_ICONS: Record<
    AiRuntimeProvider,
    { icon: IconKeys; invertInDark: boolean }
> = {
    codex: { icon: 'openAIicon', invertInDark: true },
    claude: { icon: 'claude', invertInDark: false },
    grok: { icon: 'aiProviderXAi', invertInDark: true },
    muse: { icon: 'aiProviderMetaLlama', invertInDark: false },
    kimi: { icon: 'aiProviderMoonshotai', invertInDark: true },
    qwen: { icon: 'aiProviderQwen', invertInDark: false },
    openrouter: { icon: 'openrouter', invertInDark: true },
}
export const SETTINGS_AI_RUNTIME_TASK_KINDS = [
    'chat',
    'auto_tagging',
    'content_summary',
] as const satisfies readonly AiRuntimeTaskKind[]
export const AI_RUNTIME_TASK_LABELS: Record<AiRuntimeTaskKind, string> = {
    chat: 'Sidebar AI chat',
    voice_rewrite: 'Voice rewrites',
    auto_tagging: 'Auto-tagging',
    content_summary: 'Saved-content summaries',
}
