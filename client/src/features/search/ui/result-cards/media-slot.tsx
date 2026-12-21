import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { MEDIA_SLOT_TOP_SPACING } from './constants'

const mediaSlotStyle = {
    '--media-slot-frame-21': `calc(${MEDIA_SLOT_TOP_SPACING} + 3px)`,
    '--media-slot-frame-22': `calc(${MEDIA_SLOT_TOP_SPACING} + 3px)`,
} as CSSProperties

export function ResultCardMediaSlot({
    children,
    className,
    viewMode,
}: {
    children: ReactNode
    className?: string
    viewMode?: 'list' | 'grid'
}) {
    return (
        <div
            data-result-card-media-slot="true"
            className={cn(
                'relative box-border overflow-hidden',
                viewMode === 'list' && 'rounded-lg',
                "[.result-card-frame[data-view-mode='list']_&]:flex-none [.result-card-frame[data-view-mode='list']_&]:basis-40 [.result-card-frame[data-view-mode='list']_&]:w-40 [.result-card-frame[data-view-mode='list']_&]:min-w-40 [.result-card-frame[data-view-mode='list']_&]:max-w-40 [.result-card-frame[data-view-mode='list']_&]:h-22.5 [.result-card-frame[data-view-mode='list']_&]:min-h-22.5 [.result-card-frame[data-view-mode='list']_&]:max-h-22.5 [.result-card-frame[data-view-mode='list']_&]:m-1 [.result-card-frame[data-view-mode='list']_&_.f3-ThumbnailContainer,.result-card-frame[data-view-mode='list']_&_.f3-SocialMediaPreviewGridContainer,.result-card-frame[data-view-mode='list']_&_.f3-PublicationPreviewFrame,.result-card-frame[data-view-mode='list']_&_.f3-TwitterProfileBannerContainer]:h-full [.result-card-frame[data-view-mode='list']_&_.f3-ThumbnailContainer,.result-card-frame[data-view-mode='list']_&_.f3-SocialMediaPreviewGridContainer,.result-card-frame[data-view-mode='list']_&_.f3-PublicationPreviewFrame,.result-card-frame[data-view-mode='list']_&_.f3-TwitterProfileBannerContainer]:min-h-full [.result-card-frame[data-view-mode='list']_&_.f3-ThumbnailContainer,.result-card-frame[data-view-mode='list']_&_.f3-SocialMediaPreviewGridContainer,.result-card-frame[data-view-mode='list']_&_.f3-PublicationPreviewFrame,.result-card-frame[data-view-mode='list']_&_.f3-TwitterProfileBannerContainer]:max-h-full [.result-card-frame[data-view-mode='list']_&_.f3-ThumbnailContainer,.result-card-frame[data-view-mode='list']_&_.f3-SocialMediaPreviewGridContainer,.result-card-frame[data-view-mode='list']_&_.f3-PublicationPreviewFrame,.result-card-frame[data-view-mode='list']_&_.f3-TwitterProfileBannerContainer]:aspect-auto [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:self-start",
                className,
            )}
            style={mediaSlotStyle}
        >
            {children}
        </div>
    )
}
