import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../core/logic/types'
import type {
    RumbleChannelContentEntity,
    RumbleContentEntity,
} from '@app/common/features/page-interactions/types'
import {
    buildRumbleVideoExternalId,
    getRumbleChannelPathFromUrl,
} from '@app/common/utils/url-utils/rumble-url'

import { toRumbleChannelEntity } from '../utils/to-rumble-channel-entity'

type RumbleSaveLogicDeps = BackendLogicProps<never, 'rumble'>

export class RumbleSaveLogic extends Logic<
    RumbleSaveLogicDeps,
    Record<string, never>
> {
    constructor(deps: RumbleSaveLogicDeps) {
        super({ deps, initialState: {} })
    }

    async getRumbleVideoSaveData(params: {
        incoming: Partial<RumbleContentEntity>
    }): Promise<Partial<RumbleContentEntity>> {
        const videoUrl = params.incoming.url?.trim()
        if (!videoUrl) {
            throw new Error('Rumble video URL is required')
        }

        const video = await this.deps.services.rumble.fetchVideo(videoUrl)
        const hasTranscript = video.transcript.length > 0
        return {
            ...params.incoming,
            type: 'rumble',
            external_id: buildRumbleVideoExternalId(video.videoId),
            url: video.url,
            title: video.title,
            ...(video.description ? { description: video.description } : {}),
            ...(video.authorName ? { author_name: video.authorName } : {}),
            ...(video.authorUrl ? { author_url: video.authorUrl } : {}),
            media: [
                {
                    type: 'video',
                    original_url: video.url,
                    ...(video.durationSeconds != null
                        ? { duration: video.durationSeconds }
                        : {}),
                    ...(video.thumbnailUrl
                        ? {
                              thumbnail: {
                                  type: 'image',
                                  original_url: video.thumbnailUrl,
                              },
                          }
                        : {}),
                    ...(hasTranscript
                        ? {
                              transcript: {
                                  [video.transcriptLanguage]: video.transcript,
                              },
                          }
                        : {}),
                    transcript_status: hasTranscript
                        ? 'available'
                        : 'unavailable',
                },
            ],
        }
    }

    async getRumbleChannelSaveData(params: {
        incoming: Partial<RumbleChannelContentEntity>
    }): Promise<Partial<RumbleChannelContentEntity>> {
        const channelUrl = params.incoming.url?.trim()
        if (!channelUrl || !getRumbleChannelPathFromUrl(channelUrl)) {
            throw new Error('Rumble channel URL is required')
        }

        return {
            ...params.incoming,
            ...toRumbleChannelEntity(
                await this.deps.services.rumble.fetchChannel(channelUrl),
            ),
        }
    }
}

export type RumbleSaveWorkflow = Pick<
    RumbleSaveLogic,
    'getRumbleVideoSaveData' | 'getRumbleChannelSaveData'
>
