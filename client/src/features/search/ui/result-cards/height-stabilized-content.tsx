import type { CSSProperties, MouseEvent, ReactNode, Ref } from 'react'
import { Card } from '@/features/core/ui/coss/card'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { ResultCardMediaSlot } from './media-slot'

export const HeightStabilizedContent = ({
    children,
    tags,
    media,
    mediaFooter,
    overlayFooter,
    hasMediaTopSpacing = false,
    onTextClick,
    shouldShrink,
    renderMediaBeforeChildren = false,
    viewMode,
    contentRef,
    textContentRef,
    shrunkTextHeight,
    shouldScrollWithinCard = false,
    alignContentToStart = false,
    anchorMediaToBottom = false,
    preserveTagsWhenShrunk = false,
    wrapListContentColumn = true,
    usesNestedRowMediaSlots = false,
    reserveListActionSpace = true,
}: {
    children: ReactNode
    tags: ReactNode
    media: ReactNode
    mediaFooter?: ReactNode
    overlayFooter?: ReactNode
    hasMediaTopSpacing?: boolean
    onTextClick?: (event: MouseEvent<HTMLDivElement>) => void
    shouldShrink: boolean
    renderMediaBeforeChildren?: boolean
    viewMode?: 'list' | 'grid'
    contentRef: Ref<HTMLDivElement>
    textContentRef: Ref<HTMLDivElement>
    shrunkTextHeight: number | null
    shouldScrollWithinCard?: boolean
    alignContentToStart?: boolean
    anchorMediaToBottom?: boolean
    anchorTagsToBottom?: boolean
    preserveTagsWhenShrunk?: boolean
    wrapListContentColumn?: boolean
    usesNestedRowMediaSlots?: boolean
    reserveListActionSpace?: boolean
}) => {
    const shouldRenderRowMediaSlot =
        viewMode === 'list' && !usesNestedRowMediaSlots && media != null
    const shouldRenderMediaBeforeChildrenSlot =
        renderMediaBeforeChildren && (media != null || shouldRenderRowMediaSlot)
    const shouldRenderMediaAfterChildrenSlot =
        !renderMediaBeforeChildren &&
        (media != null || shouldRenderRowMediaSlot)
    const shouldHideTagsWhenShrunk =
        shouldShrink && media != null && !preserveTagsWhenShrunk
    const shouldFadeShrunkText = shouldShrink
    const mediaContent =
        viewMode !== 'list' && media != null ? (
            <Card className="relative overflow-hidden">
                {media}
                {mediaFooter}
            </Card>
        ) : (
            <>
                {media}
                {mediaFooter}
            </>
        )
    const contentChildren =
        viewMode === 'list' && wrapListContentColumn ? (
            <div
                data-testid="row-result-content-column"
                className={cn(
                    "w-full min-w-0 flex flex-col [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:m-4",
                )}
            >
                {children}
            </div>
        ) : (
            children
        )
    return (
        <div
            ref={contentRef}
            className={cn(
                'flex-1 relative flex flex-col justify-start min-w-0 min-h-0',
                (shouldScrollWithinCard || shouldShrink) && 'overflow-hidden',
                !(shouldScrollWithinCard || shouldShrink) && 'overflow-visible',
                (viewMode === 'grid' || alignContentToStart) &&
                    cn('justify-start'),
                viewMode === 'list' &&
                    cn(
                        'flex',
                        'flex-row',
                        'items-stretch',
                        (media != null || shouldRenderRowMediaSlot) && 'gap-3',
                        !(media != null || shouldRenderRowMediaSlot) && 'gap-0',
                        "[&_[data-testid='text-section']]:flex-auto",
                        "[&_[data-testid='text-section']]:min-w-0",
                        "[&_[data-testid='text-section']]:self-stretch",
                        "[&_[data-testid='text-section']]:flex",
                        "[&_[data-testid='text-section']]:flex-col",
                        "[&_[data-testid='text-section']]:justify-center",
                        "[.result-card-frame[data-result-card-expanded='true']_&_[data-testid='text-section']]:justify-start",
                        "[&_[data-result-card-media-slot='true']]:-order-1",
                        "[&_[data-result-card-media-slot='true']]:self-center",
                        "[.result-card-frame[data-result-card-expanded='true']_&_[data-result-card-media-slot='true']]:self-start",
                    ),
            )}
        >
            {shouldRenderMediaBeforeChildrenSlot && (
                <ResultCardMediaSlot
                    viewMode={viewMode}
                    className={anchorMediaToBottom ? 'pt-1' : undefined}
                >
                    {mediaContent}
                </ResultCardMediaSlot>
            )}
            {children && (
                <div
                    role="presentation"
                    style={
                        {
                            '--text-section-height':
                                shrunkTextHeight != null
                                    ? `${shrunkTextHeight}px`
                                    : undefined,
                        } as CSSProperties
                    }
                    ref={textContentRef}
                    data-testid="text-section"
                    onClick={onTextClick}
                    className={cn(
                        'min-w-0',
                        viewMode !== 'list' && media != null && 'px-2 pt-2',
                        shouldShrink &&
                            cn(
                                'flex-auto',
                                'min-h-0',
                                'overflow-hidden',
                                'relative',
                            ),
                        'result-card-collapsed-content',
                        !shouldShrink &&
                            shouldScrollWithinCard &&
                            cn('flex-auto', 'min-h-0', 'overflow-auto', 'pb-6'),
                        shouldShrink &&
                            shrunkTextHeight != null &&
                            cn(
                                'h-(--text-section-height)',
                                'overflow-hidden',
                                'relative',
                            ),
                        shouldShrink &&
                            shouldFadeShrunkText &&
                            cn(
                                'after:absolute',
                                'after:inset-x-0',
                                'after:bottom-0',
                                'after:h-7.5',
                                'after:pointer-events-none',
                                'after:z-2',
                            ),
                    )}
                >
                    {contentChildren}
                </div>
            )}
            <div
                data-testid="tags-slot"
                className={cn(
                    viewMode === 'list' && 'hidden',
                    media != null && 'px-2 pb-2 empty:pb-0',
                    shouldHideTagsWhenShrunk && 'absolute',
                    !shouldHideTagsWhenShrunk && 'relative',
                    shouldHideTagsWhenShrunk && 'pointer-events-none',
                    !shouldHideTagsWhenShrunk && 'pointer-events-auto',
                    shouldScrollWithinCard ? 'z-2' : 'z-auto',
                    !shouldHideTagsWhenShrunk &&
                        shouldScrollWithinCard &&
                        cn(
                            'before:absolute',
                            'before:inset-x-0',
                            'before:bottom-full',
                            'before:h-8',
                            'before:pointer-events-none',
                        ),
                )}
            >
                {tags}
            </div>
            {shouldRenderMediaAfterChildrenSlot && (
                <ResultCardMediaSlot
                    viewMode={viewMode}
                    className={cn(
                        viewMode === 'grid' && children
                            ? 'pt-3'
                            : anchorMediaToBottom &&
                                  !shouldShrink &&
                                  !hasMediaTopSpacing &&
                                  'pt-1',
                    )}
                >
                    {mediaContent}
                </ResultCardMediaSlot>
            )}
            {viewMode === 'list' && reserveListActionSpace && (
                <div
                    aria-hidden="true"
                    className={cn(
                        'shrink-0',
                        media != null || shouldRenderRowMediaSlot
                            ? 'w-25'
                            : 'w-28',
                    )}
                />
            )}
            {overlayFooter}
        </div>
    )
}
