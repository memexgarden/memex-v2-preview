export type ResolveYoutubeChannelRssInput = {
    url?: string
}

export type YoutubeRssFeedType =
    | 'all'
    | 'videos'
    | 'shorts'
    | 'live'
    | 'playlist'

export type YoutubeRssFeedOutput = {
    type: YoutubeRssFeedType
    feedType: 'youtubeChannel' | 'youtubePlaylist'
    title: string
    rssFeedUrl: string
    youtubeChannelId?: string
    playlistId?: string
}

export type YoutubeChannelPlaylist = {
    playlistId: string
    title: string
}

export type ResolveYoutubeChannelRssOutput = {
    inputUrl: string
    channelId: string
    rssFeedUrl: string
    canonicalChannelUrl: string
    resolvedFrom: 'channel-url' | 'feed-url' | 'youtube-html'
    feeds: YoutubeRssFeedOutput[]
    channelTitle?: string
    channelAvatarUrl?: string
}

export type YoutubeChannelDirectMatch = {
    channelId: string
    resolvedFrom: ResolveYoutubeChannelRssOutput['resolvedFrom']
}
