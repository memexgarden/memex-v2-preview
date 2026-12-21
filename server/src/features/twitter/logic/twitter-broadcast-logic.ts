import { Logic } from '@app/common/features/core/logic/logic'
import type { VideoMediaEntry } from '@app/common/features/page-interactions/types'
import { getTwitterBroadcastId } from '@app/common/features/twitter/utils/broadcasts'
import type { BackendLogicProps } from '../../../functions/types'
import { hasTwitterVideoTranscript } from '../utils/has-twitter-video-transcript'

type TwitterBroadcastLogicProps = BackendLogicProps<never, 'twitter'>

export class TwitterBroadcastLogic extends Logic<
    TwitterBroadcastLogicProps,
    Record<string, never>
> {
    constructor(deps: TwitterBroadcastLogicProps) {
        super({ deps, initialState: {} })
    }

    async resolveReplay(video: VideoMediaEntry): Promise<VideoMediaEntry> {
        const broadcastId = getTwitterBroadcastId(video.original_url)
        if (!broadcastId || hasTwitterVideoTranscript(video)) {
            return video
        }
        const broadcast =
            await this.deps.services.twitter.fetchBroadcast(broadcastId)
        if (!['ended', 'timed_out'].includes(broadcast.state.toLowerCase())) {
            throw new Error(
                `X broadcast ${broadcastId} has not finished. Retry when its replay is available.`,
            )
        }
        if (!broadcast.availableForReplay) {
            throw new Error(
                `X broadcast ${broadcastId} has no replay available`,
            )
        }
        const playbackUrl = new URL(broadcast.playbackUrl)
        if (
            playbackUrl.protocol !== 'https:' ||
            !playbackUrl.pathname.endsWith('.m3u8') ||
            playbackUrl.pathname.includes('/geoblocked/')
        ) {
            throw new Error(
                `X broadcast ${broadcastId} did not provide an accessible HLS replay`,
            )
        }
        return {
            ...video,
            audio_url: broadcast.playbackUrl,
            ...(broadcast.duration != null
                ? { duration: broadcast.duration }
                : {}),
        }
    }
}
