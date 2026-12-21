import { useLogic } from '@/features/core/logic/use-logic'
import { buildInlineYoutubeEmbedUrl } from '@app/common/utils/url-utils/youtube-url'
import { ExtUIContextType } from '@/ui-scripts/types'
import { VideoThumbnailPreview } from './video-thumbnail-preview'
import { YoutubeCardMediaLogic } from './youtube-card-media-logic'

export const YoutubeCardMedia = ({
    youtubeId,
    title,
    thumbnailUrl,
    thumbnailFallbackUrls,
    durationInSeconds,
    isMatched,
    bgModules,
}: {
    youtubeId: string
    title?: string
    thumbnailUrl?: string
    thumbnailFallbackUrls?: string[]
    durationInSeconds?: number
    isMatched: boolean
    bgModules?: ExtUIContextType['bgModules']
}) => {
    const { logic, state } = useLogic({
        LogicClass: YoutubeCardMediaLogic,
        deps: {},
    })
    return (
        <div
            data-media-match={isMatched ? 'true' : undefined}
            data-result-card-interactive="true"
            data-youtube-player="true"
            data-video-preview="true"
            role="presentation"
            onClick={state.isPlaying ? undefined : logic.play}
            className="f3-ThumbnailContainer group/video relative block w-full aspect-video overflow-hidden bg-card cursor-pointer"
        >
            {state.isPlaying ? (
                /* oxlint-disable-next-line react/iframe-missing-sandbox -- cross-origin YouTube embed requires allow-scripts and allow-same-origin for playback */
                <iframe
                    src={buildInlineYoutubeEmbedUrl({
                        youtubeId,
                        startTime: 0,
                        autoplay: true,
                    })}
                    title={title ? `${title}, YouTube video` : 'YouTube video'}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allowFullScreen
                    className="absolute inset-0 size-full border-0"
                />
            ) : (
                <VideoThumbnailPreview
                    thumbnailUrl={thumbnailUrl}
                    thumbnailFallbackUrls={thumbnailFallbackUrls}
                    alt={title || 'YouTube video'}
                    durationInSeconds={durationInSeconds}
                    onPlay={logic.play}
                    bgModules={bgModules}
                />
            )}
        </div>
    )
}
