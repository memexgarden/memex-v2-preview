import type { YoutubeVideoInfo } from '@app/common/features/youtube/types'
import type {
    YoutubeChannelImage,
    YoutubeContentEntity,
} from '@app/common/features/page-interactions/types'
import type { FunctionHandlerDeps } from '../../../functions/types'

function pickLargestYoutubeChannelImage(
    images: YoutubeVideoInfo['channel_thumbnail'],
): YoutubeChannelImage | undefined {
    if (!Array.isArray(images) || images.length === 0) {
        return undefined
    }

    return [...images].sort((left, right) => {
        const widthDiff = (right.width ?? 0) - (left.width ?? 0)
        if (widthDiff !== 0) {
            return widthDiff
        }

        return (right.height ?? 0) - (left.height ?? 0)
    })[0]
}

export async function ensureYoutubeChannelSaved(params: {
    deps: FunctionHandlerDeps
    metadata: Partial<YoutubeContentEntity>
    videoInfo?: YoutubeVideoInfo | null
}): Promise<boolean> {
    const channelId = params.metadata.channel_id?.trim()
    if (!channelId) {
        return false
    }

    const existingChannel =
        await params.deps.storage.pageInteractions.getContentEntityByExternalId(
            channelId,
            params.deps.userId ?? '',
        )
    if (existingChannel?.type === 'youtubeChannel') {
        return false
    }

    const channelAvatar = pickLargestYoutubeChannelImage(
        params.videoInfo?.channel_thumbnail,
    )
    const channelTitle = params.metadata.channel_title?.trim()
    const saveResult =
        await params.deps.sharingRuntimeWorkflow.saveContentEntity(
            {
                data: {
                    type: 'youtubeChannel',
                    external_id: channelId,
                    url: `https://www.youtube.com/channel/${channelId}`,
                    ...(channelTitle ? { title: channelTitle } : {}),
                    ...(channelAvatar ? { avatar: [channelAvatar] } : {}),
                },
                skipUserLibrary: true,
                skipBilling: true,
            },
            params.deps,
        )
    return saveResult.isNew
}
