import type { RumbleChannelContentEntity } from '@app/common/features/page-interactions/types'
import { buildRumbleChannelExternalId } from '@app/common/utils/url-utils/rumble-url'
import type { RumbleChannelData } from '../services'

export function toRumbleChannelEntity(
    channel: RumbleChannelData,
): Partial<RumbleChannelContentEntity> {
    return {
        type: 'rumbleChannel',
        external_id: buildRumbleChannelExternalId(channel.channelPath),
        url: channel.url,
        channel_path: channel.channelPath,
        title: channel.title,
        ...(channel.description ? { description: channel.description } : {}),
        ...(channel.followerCount != null
            ? { follower_count: channel.followerCount }
            : {}),
        ...(channel.avatarUrl
            ? { media: [{ type: 'avatar', original_url: channel.avatarUrl }] }
            : {}),
    }
}
