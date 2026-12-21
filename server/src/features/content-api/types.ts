import type { Effect } from 'effect'
import type {
    FetchedSocialContent,
    ProviderResponseRecording,
} from '@app/common/features/content-api/types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { toRumbleChannelEntity } from '../rumble/utils/to-rumble-channel-entity'
import type { GetContentLogic } from './logic/get-content-logic'
import type { ReplayMemexGardenContentLogic } from './logic/replay-memex-garden-content-logic'
import type { ContentFetchStorage } from './storage/content-fetch-storage'
import type { MemexPricesLogic } from '../memex-services/logic/memex-prices-logic'

type Entity = Partial<ContentEntity>
type RumbleChannel = Parameters<typeof toRumbleChannelEntity>[0]

export type FetchSocialContentDependencies = {
    storage: Pick<ContentFetchStorage, 'save'>
    // A self-hosted server does not charge its own users, as for saves.
    selfHosted: boolean
    billing: {
        assertCanStartSaveStep: (
            userId: string,
            requiredUsageMicros: number,
        ) => Promise<void>
        chargeUsageBalance: (params: {
            userId: string
            usageMicros: number
            action: string
            details: Record<string, unknown>
        }) => Promise<unknown>
    }
    recordProviderResponses: <T>(
        work: Effect.Effect<T, unknown>,
    ) => Effect.Effect<
        { result: T; recording: ProviderResponseRecording },
        unknown
    >
    providers: {
        getTweetSaveData: (params: {
            tweetId: string
            userId: string
        }) => Promise<{
            entity: Entity & { author_handle?: string | null }
            quotedTweetExternalId?: string | null
        }>
        getTwitterProfileData: (params: {
            username: string
            userId: string
        }) => Promise<Entity>
        getYoutubeMetadata: (params: {
            userId: string
            youtubeId: string
        }) => Promise<
            Entity & {
                channel_id?: string | null
                channel_title?: string | null
            }
        >
        getYoutubeCaptions: (params: {
            userId: string
            youtubeId: string
        }) => Promise<Entity>
        getTiktokVideoCoreData: (externalId: string) => Promise<Entity>
        getInstagramPostData: (params: {
            sourceUrl: string
            shortcode: string
        }) => Promise<Entity & { author_handle?: string | null }>
        getInstagramProfileData: (params: {
            sourceUrl?: string
            handle: string
        }) => Promise<Entity>
        getFacebookPostData: (params: {
            sourceUrl: string
            sourceExternalId?: string
        }) => Promise<Entity>
        getLinkedInPostSaveData: (url: string) => Promise<{
            entity: Entity
            quotedPostUrl?: string | null
        }>
        getLinkedInProfileSaveData: (url: string) => Promise<Entity>
        getLinkedInCompanySaveData: (url: string) => Promise<Entity>
        fetchRedditPostByUrl: (url: string) => Promise<{
            entity: Entity & { subreddit_name?: string | null }
        }>
        fetchRedditSubredditByName: (
            subredditName: string,
        ) => Promise<{ entity: Entity }>
        getRumbleVideoSaveData: (
            url: string,
        ) => Promise<Entity & { author_url?: string | null }>
        fetchRumbleChannel: (channelUrl: string) => Promise<RumbleChannel>
    }
}

export type ContentApiWorkflow = {
    fetchSocialContent: {
        executeEffect: (params: {
            userId: string
            url: string
        }) => Effect.Effect<FetchedSocialContent, unknown>
    }
    getContent: GetContentLogic
    memexGardenContent: ReplayMemexGardenContentLogic
    prices: MemexPricesLogic
}
