import type {
    RumbleChannelData,
    RumbleVideoData,
} from '~/features/rumble/types'
import { SocialContentProviderError } from './provider-config'
import {
    asRecord,
    asArray,
    asNumber,
    firstValue,
    firstString,
} from './payload-helpers'
import { normalizeTranscript } from './youtube-transcript-payload'

export function toRumbleVideoData(payload: unknown): RumbleVideoData {
    const item = asRecord(firstValue(payload, ['item']))
    const videoId = firstString(item, ['id'])
    const url = firstString(item, ['url'])
    const title = firstString(item, ['title'])
    if (!videoId || !url || !title) {
        throw new SocialContentProviderError({
            code: 'invalid_response',
            message:
                'Social-content provider returned an incomplete Rumble video',
        })
    }
    const thumbnail = asArray(item?.media)
        .map(asRecord)
        .find((entry) => firstString(entry, ['role']) === 'thumbnail')
    const segments = asArray(firstValue(payload, ['transcript.segments']))
    const languageCode = firstString(
        asRecord(firstValue(payload, ['transcript'])),
        ['language'],
    )
    return {
        videoId: videoId.toLowerCase(),
        url,
        title,
        description: firstString(item, ['description', 'text']),
        authorName: firstString(item, ['author.display_name']),
        authorUrl: firstString(item, ['author.profile_url']),
        thumbnailUrl: firstString(thumbnail, ['url']),
        durationSeconds: asNumber(
            firstValue(payload, ['rumble.duration_seconds']),
        ),
        transcriptLanguage: languageCode?.split('-')[0]?.toLowerCase() || 'en',
        transcript: segments.length > 0 ? normalizeTranscript(payload) : [],
    }
}

export function toRumbleChannelData(payload: unknown): RumbleChannelData {
    const profile = asRecord(firstValue(payload, ['profile']))
    const channelPath = firstString(profile, ['handle'])
    const url = firstString(profile, ['profile_url'])
    const title = firstString(profile, ['display_name'])
    if (!channelPath || !url || !title) {
        throw new SocialContentProviderError({
            code: 'invalid_response',
            message:
                'Social-content provider returned an incomplete Rumble channel',
        })
    }
    return {
        channelPath,
        url,
        title,
        description: firstString(profile, ['bio', 'description']),
        avatarUrl: firstString(profile, ['avatar.url']),
        followerCount: asNumber(profile?.followers),
    }
}
