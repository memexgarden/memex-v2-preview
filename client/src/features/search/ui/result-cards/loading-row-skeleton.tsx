import type { ComponentType, ReactNode } from 'react'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import { cn } from '@/features/core/ui/coss/lib/utils'

type LoadingSkeletonSurfaceShape = {
    x: number
    y: number
    width: number
    height: number
}

export type LoadingRowSkeletonFrameProps = {
    children?: ReactNode
    className?: string
    $viewMode?: 'list' | 'grid'
    'data-testid'?: string
    'data-view-mode'?: string
}

export type LoadingRowSkeletonMediaSlotProps = {
    children?: ReactNode
    className?: string
    $anchorToBottom: boolean
    $hasCollapsedGap: boolean
    $hasTopSpacing: boolean
    'data-result-card-media-slot'?: string
}

export type LoadingRowSkeletonProps = {
    cardFrame: ComponentType<LoadingRowSkeletonFrameProps>
    mediaSlotFrame: ComponentType<LoadingRowSkeletonMediaSlotProps>
    viewMode?: 'list' | 'grid'
    skeletonVariant?: LoadingRowSkeletonGridVariant
    hasMedia?: boolean
    titleWidth?: string
    subtitleWidth?: string
    lineCount?: number
    lineWidths?: readonly string[]
    widthPx?: number
    heightPx?: number
    testId?: string
    className?: string
}

export type LoadingRowSkeletonGridVariant =
    | 'generic'
    | 'social-post-with-media'
    | 'social-post'
    | 'image'
    | 'website'

const LOADING_ROW_SKELETON_VIEWBOX_WIDTH = 1000
const LOADING_ROW_SKELETON_VIEWBOX_HEIGHT = 1000
const LOADING_ROW_SKELETON_GRID_INSET = 20
const LOADING_ROW_SKELETON_GRID_SOCIAL_HEADER_INSET = 8
const LOADING_ROW_SKELETON_GRID_MEDIA_INSET = 3
const LOADING_ROW_SKELETON_GRID_AVATAR_SIZE = 37
const LOADING_ROW_SKELETON_GRID_SOCIAL_HEADER_GAP = 12

export const LoadingRowSkeleton = ({
    cardFrame: CardFrame,
    mediaSlotFrame: MediaSlotFrame,
    viewMode = 'list',
    skeletonVariant = 'generic',
    hasMedia = true,
    titleWidth = '72%',
    subtitleWidth = '46%',
    lineCount = 2,
    lineWidths = ['92%', '68%', '78%'],
    widthPx,
    heightPx,
    testId,
    className,
}: LoadingRowSkeletonProps) => {
    if (viewMode === 'grid') {
        const gridViewBoxWidth = widthPx ?? LOADING_ROW_SKELETON_VIEWBOX_WIDTH
        const gridViewBoxHeight =
            heightPx ?? LOADING_ROW_SKELETON_VIEWBOX_HEIGHT
        const gridShapes = buildGridSkeletonShapes({
            hasMedia,
            lineCount,
            lineWidths,
            skeletonVariant,
            titleWidth,
            viewBoxWidth: gridViewBoxWidth,
            viewBoxHeight: gridViewBoxHeight,
        })

        return (
            <CardFrame
                className={cn(
                    'relative isolate w-full box-border cursor-default pointer-events-none',
                    className,
                )}
                data-testid={testId}
                data-view-mode="grid"
                $viewMode="grid"
            >
                <div
                    aria-hidden="true"
                    className="relative w-full"
                    style={{ height: gridViewBoxHeight }}
                >
                    {gridShapes.map((shape, index) => (
                        <Skeleton
                            key={index}
                            className="absolute"
                            style={{
                                left: `${(shape.x / gridViewBoxWidth) * 100}%`,
                                top: shape.y,
                                width: `${(shape.width / gridViewBoxWidth) * 100}%`,
                                height: shape.height,
                            }}
                        />
                    ))}
                </div>
            </CardFrame>
        )
    }

    return (
        <CardFrame
            className={cn(
                'relative isolate w-full box-border cursor-default pointer-events-none',
                className,
            )}
            data-testid={testId}
            data-view-mode="list"
            $viewMode="list"
        >
            <div
                className="flex items-stretch gap-3 min-h-0 w-full"
                aria-hidden="true"
            >
                <MediaSlotFrame
                    className="self-center -order-1"
                    data-result-card-media-slot="true"
                    $anchorToBottom={false}
                    $hasCollapsedGap={false}
                    $hasTopSpacing={false}
                >
                    <Skeleton className="w-full h-full" />
                </MediaSlotFrame>
                <div className="flex flex-auto flex-col justify-center gap-2 min-w-0">
                    <Skeleton
                        className="h-4 max-w-full"
                        style={{ width: titleWidth }}
                    />
                    <Skeleton
                        className="h-3 max-w-full"
                        style={{ width: subtitleWidth }}
                    />
                </div>
            </div>
        </CardFrame>
    )
}

function buildGridSkeletonShapes(params: {
    hasMedia: boolean
    lineCount: number
    lineWidths: readonly string[]
    skeletonVariant: LoadingRowSkeletonGridVariant
    titleWidth: string
    viewBoxWidth: number
    viewBoxHeight: number
}): LoadingSkeletonSurfaceShape[] {
    if (params.skeletonVariant === 'social-post-with-media') {
        return buildSocialPostGridSkeletonShapes({
            hasAvatar: true,
            hasMedia: true,
            viewBoxWidth: params.viewBoxWidth,
            viewBoxHeight: params.viewBoxHeight,
        })
    }

    if (params.skeletonVariant === 'social-post') {
        return buildSocialPostGridSkeletonShapes({
            hasAvatar: true,
            hasMedia: false,
            viewBoxWidth: params.viewBoxWidth,
            viewBoxHeight: params.viewBoxHeight,
        })
    }

    if (params.skeletonVariant === 'image') {
        return buildImageGridSkeletonShapes({
            viewBoxWidth: params.viewBoxWidth,
            viewBoxHeight: params.viewBoxHeight,
        })
    }

    if (params.skeletonVariant === 'website') {
        return buildSocialPostGridSkeletonShapes({
            hasAvatar: false,
            hasMedia: true,
            viewBoxWidth: params.viewBoxWidth,
            viewBoxHeight: params.viewBoxHeight,
        })
    }

    const contentX = LOADING_ROW_SKELETON_GRID_INSET
    const contentWidth = Math.max(
        0,
        params.viewBoxWidth - LOADING_ROW_SKELETON_GRID_INSET * 2,
    )
    const titleY = 18
    const titleHeight = 18
    const bodyLineHeight = 12
    const firstBodyLineHeight = 12
    const bodyLineGap = 8
    const bodyStartY = titleY + titleHeight + 18
    const bodyLineCount = params.hasMedia
        ? Math.min(params.lineCount, 1)
        : params.lineCount
    let bodyNextY = bodyStartY
    const bodyShapes = Array.from({ length: bodyLineCount }, (_, index) => {
        const height = index === 0 ? firstBodyLineHeight : bodyLineHeight
        const shape: LoadingSkeletonSurfaceShape = {
            x: contentX,
            y: bodyNextY,
            width: resolveSkeletonWidth(
                params.lineWidths[index % params.lineWidths.length] ??
                    params.lineWidths[0],
                contentWidth,
            ),
            height,
        }
        bodyNextY += height + bodyLineGap

        return shape
    })
    const mediaY = Math.max(104, bodyNextY + 24)
    const mediaBottomInset = LOADING_ROW_SKELETON_GRID_INSET
    const mediaHeight = Math.max(
        0,
        params.viewBoxHeight - mediaY - mediaBottomInset,
    )

    return [
        {
            x: contentX,
            y: titleY,
            width: resolveSkeletonWidth(params.titleWidth, contentWidth),
            height: titleHeight,
        },
        ...bodyShapes,
        ...(params.hasMedia
            ? [
                  {
                      x: contentX,
                      y: mediaY,
                      width: contentWidth,
                      height: mediaHeight,
                  },
              ]
            : []),
    ]
}

function buildSocialPostGridSkeletonShapes(params: {
    hasAvatar: boolean
    hasMedia: boolean
    viewBoxWidth: number
    viewBoxHeight: number
}): LoadingSkeletonSurfaceShape[] {
    const headerX = params.hasAvatar
        ? LOADING_ROW_SKELETON_GRID_SOCIAL_HEADER_INSET
        : 16
    const contentX = LOADING_ROW_SKELETON_GRID_INSET
    const contentWidth = Math.max(
        0,
        params.viewBoxWidth - LOADING_ROW_SKELETON_GRID_INSET * 2,
    )
    const headerRightInset = params.hasAvatar
        ? LOADING_ROW_SKELETON_GRID_SOCIAL_HEADER_INSET
        : 16
    const topY = params.hasAvatar
        ? LOADING_ROW_SKELETON_GRID_SOCIAL_HEADER_INSET
        : 16
    const textX = params.hasAvatar
        ? headerX +
          LOADING_ROW_SKELETON_GRID_AVATAR_SIZE +
          LOADING_ROW_SKELETON_GRID_SOCIAL_HEADER_GAP
        : headerX
    const textWidth = Math.max(
        0,
        params.viewBoxWidth - textX - headerRightInset,
    )
    const titleRowHeight = 20
    const metadataRowHeight = 20
    const headerRowGap = 4
    const primaryLineHeight = 15
    const secondaryLineHeight = 10
    const primaryLineY = topY + (titleRowHeight - primaryLineHeight) / 2
    const secondaryLineY =
        topY +
        titleRowHeight +
        headerRowGap +
        (metadataRowHeight - secondaryLineHeight) / 2
    const mediaY = topY + titleRowHeight + headerRowGap + metadataRowHeight + 15
    const textOnlyLineGap = 11
    const shapes: LoadingSkeletonSurfaceShape[] = []

    if (params.hasAvatar) {
        shapes.push({
            x: headerX,
            y: topY,
            width: LOADING_ROW_SKELETON_GRID_AVATAR_SIZE,
            height: LOADING_ROW_SKELETON_GRID_AVATAR_SIZE,
        })
    }

    shapes.push(
        {
            x: textX,
            y: primaryLineY,
            width: Math.min(textWidth, params.viewBoxWidth * 0.56),
            height: primaryLineHeight,
        },
        {
            x: textX,
            y: secondaryLineY,
            width: Math.min(textWidth * 0.5, params.viewBoxWidth * 0.32),
            height: secondaryLineHeight,
        },
    )

    if (!params.hasMedia) {
        const textLineStartY = secondaryLineY + secondaryLineHeight + 26
        const textLineHeight = 11
        const textLineWidths = [0.88, 0.72, 0.8, 0.54]

        textLineWidths.forEach((widthRatio, index) => {
            shapes.push({
                x: contentX,
                y: textLineStartY + index * (textLineHeight + textOnlyLineGap),
                width: contentWidth * widthRatio,
                height: textLineHeight,
            })
        })

        return shapes
    }

    shapes.push({
        x: LOADING_ROW_SKELETON_GRID_MEDIA_INSET,
        y: mediaY,
        width: Math.max(
            0,
            params.viewBoxWidth - LOADING_ROW_SKELETON_GRID_MEDIA_INSET * 2,
        ),
        height: Math.max(
            0,
            params.viewBoxHeight -
                mediaY -
                LOADING_ROW_SKELETON_GRID_MEDIA_INSET,
        ),
    })

    return shapes
}

function buildImageGridSkeletonShapes(params: {
    viewBoxWidth: number
    viewBoxHeight: number
}): LoadingSkeletonSurfaceShape[] {
    return [
        {
            x: LOADING_ROW_SKELETON_GRID_MEDIA_INSET,
            y: LOADING_ROW_SKELETON_GRID_MEDIA_INSET,
            width: Math.max(
                0,
                params.viewBoxWidth - LOADING_ROW_SKELETON_GRID_MEDIA_INSET * 2,
            ),
            height: Math.max(
                0,
                params.viewBoxHeight -
                    LOADING_ROW_SKELETON_GRID_MEDIA_INSET * 2,
            ),
        },
    ]
}

function resolveSkeletonWidth(width: string, availableWidth: number) {
    if (!width.endsWith('%')) {
        const numericWidth = Number.parseFloat(width)
        return Number.isFinite(numericWidth) ? numericWidth : availableWidth
    }

    const percentage = Number.parseFloat(width)
    return Number.isFinite(percentage)
        ? (percentage / 100) * availableWidth
        : availableWidth
}
