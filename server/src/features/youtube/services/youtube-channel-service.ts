import type {
    YoutubeChannelInfo,
    YoutubeChannelServiceInterface,
    YoutubeChannelVideo,
    YoutubeChannelVideoPage,
    YoutubeChannelVideoPageFetchOptions,
    YoutubeChannelVideosFetchOptions,
} from './types'
import { socialProviderAdapterRequired } from './social-provider-adapter-required'

export class YoutubeChannelService implements YoutubeChannelServiceInterface {
    async fetchChannelInfo(channelId: string): Promise<YoutubeChannelInfo> {
        throw socialProviderAdapterRequired(
            `YouTube channel info acquisition for ${channelId}`,
        )
    }

    async searchChannels(query: string): Promise<YoutubeChannelInfo[]> {
        throw socialProviderAdapterRequired(
            `YouTube channel search for ${query}`,
        )
    }

    async fetchChannelVideos(
        channelId: string,
        _options: YoutubeChannelVideosFetchOptions = {},
    ): Promise<YoutubeChannelVideo[]> {
        throw socialProviderAdapterRequired(
            `YouTube channel video acquisition for ${channelId}`,
        )
    }

    async fetchChannelVideoPage(
        channelId: string,
        _options: YoutubeChannelVideoPageFetchOptions = {},
    ): Promise<YoutubeChannelVideoPage> {
        throw socialProviderAdapterRequired(
            `YouTube channel video page acquisition for ${channelId}`,
        )
    }
}
