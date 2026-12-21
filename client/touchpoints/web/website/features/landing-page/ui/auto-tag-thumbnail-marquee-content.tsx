import type { FC } from 'react'
import { Badge } from '@/features/core/ui/coss/badge'
import { Card } from '@/features/core/ui/coss/card'
import { ResolvedImage } from '@/features/image-support/ui/resolved-image'
import { LoopingTrack } from '../../landing-page-shared/ui/looping-track'
import autoTagThumbnailItems from './auto-tag-thumbnail-items.json'

type AutoTagThumbnailItem = {
    id: string
    title: string
    tag: string
    imageSrc: string
}

const AUTO_TAG_THUMBNAIL_ITEMS =
    autoTagThumbnailItems as ReadonlyArray<AutoTagThumbnailItem>
const AUTO_TAG_THUMBNAIL_COLUMNS = [0, 1, 2].map((columnIndex) =>
    AUTO_TAG_THUMBNAIL_ITEMS.filter(
        (_, itemIndex) => itemIndex % 3 === columnIndex,
    ),
)
const AUTO_TAG_COLUMN_SCROLL_DURATIONS_S = [44, 52, 48] as const

export const AutoTagThumbnailMarqueeContent: FC<{
    isVisible: boolean
}> = ({ isVisible }) => (
    <>
        {AUTO_TAG_THUMBNAIL_COLUMNS.map((columnItems, columnIndex) => (
            <LoopingTrack
                key={columnIndex}
                className="flex min-w-0 flex-col"
                axis="y"
                from={columnIndex === 1 ? '-50%' : '0%'}
                to={columnIndex === 1 ? '0%' : '-50%'}
                durationS={AUTO_TAG_COLUMN_SCROLL_DURATIONS_S[columnIndex]}
                paused={!isVisible}
            >
                {[0, 1].map((trackIndex) => (
                    <div
                        key={trackIndex}
                        aria-hidden={trackIndex === 1 || undefined}
                        className="flex min-w-0 flex-col gap-4 pb-4 max-sm:gap-2 max-sm:pb-2"
                    >
                        {columnItems.map((item) => (
                            <Card
                                key={`${trackIndex}-${item.id}`}
                                className="relative aspect-8/5 w-full overflow-hidden"
                            >
                                <ResolvedImage
                                    src={item.imageSrc}
                                    component="img"
                                    alt={item.title}
                                    loading="lazy"
                                    decoding="async"
                                    className="absolute inset-0 size-full object-cover"
                                />
                                <div className="absolute inset-x-2 bottom-2 z-2 flex justify-end">
                                    <Badge className="min-w-0 max-w-full">
                                        <span className="min-w-0 truncate">
                                            #{item.tag}
                                        </span>
                                    </Badge>
                                </div>
                            </Card>
                        ))}
                    </div>
                ))}
            </LoopingTrack>
        ))}
    </>
)
