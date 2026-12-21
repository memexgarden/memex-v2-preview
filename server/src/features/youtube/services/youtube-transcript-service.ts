import type {
    TranscriptSegment,
    YoutubeVideoInfo,
} from '@app/common/features/youtube/types'
import type { YoutubeTranscriptServiceInterface } from './types'
import { socialProviderAdapterRequired } from './social-provider-adapter-required'

export class YoutubeTranscriptService implements YoutubeTranscriptServiceInterface {
    async fetchVideoInfo(videoId: string): Promise<YoutubeVideoInfo> {
        throw socialProviderAdapterRequired(
            `YouTube video info acquisition for ${videoId}`,
        )
    }

    async fetchTranscript(
        videoId: string,
        language: string,
    ): Promise<TranscriptSegment[]> {
        throw socialProviderAdapterRequired(
            `YouTube transcript acquisition for ${videoId} (${language})`,
        )
    }
}
