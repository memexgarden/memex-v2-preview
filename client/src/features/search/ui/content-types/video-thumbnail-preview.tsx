import {
    OverlayBadge,
    OverlayButton,
} from '@/features/core/ui/project-registry/overlay-button/overlay-button'
import { PlayIcon } from '@/features/icons'
import { ExtUIContextType } from '@/ui-scripts/types'
import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import type { MouseEvent } from 'react'
import { CachedImage } from './image'

export const VideoPlayIndicator = () => (
    <OverlayButton
        render={<span />}
        aria-hidden="true"
        size="icon-xl"
        className="pointer-events-none absolute top-1/2 left-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
    >
        <PlayIcon className="fill-current" />
    </OverlayButton>
)

export const VideoThumbnailPreview = ({
    thumbnailUrl,
    thumbnailFallbackUrls,
    alt,
    durationInSeconds,
    onPlay,
    bgModules,
}: {
    thumbnailUrl?: string
    thumbnailFallbackUrls?: string[]
    alt: string
    durationInSeconds?: number
    onPlay?: (event: MouseEvent<HTMLElement>) => void
    bgModules?: ExtUIContextType['bgModules']
}) => (
    <>
        <CachedImage
            src={thumbnailUrl}
            fallbackSrcs={thumbnailFallbackUrls}
            alt={alt}
            component="img"
            bgModules={bgModules}
            className="block size-full object-cover transition-transform duration-300 ease-out group-hover/video:scale-105"
        />
        {durationInSeconds != null ? (
            <OverlayBadge
                isOverMedia
                className="pointer-events-none absolute top-2 left-2"
            >
                {formatSecondsToHHMMSS(durationInSeconds)}
            </OverlayBadge>
        ) : null}
        <OverlayButton
            aria-label="Play video"
            data-result-card-interactive={onPlay ? 'true' : undefined}
            onClick={onPlay}
            type="button"
            size="icon-xl"
            className="absolute top-1/2 left-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
        >
            <PlayIcon className="fill-current" />
        </OverlayButton>
    </>
)
