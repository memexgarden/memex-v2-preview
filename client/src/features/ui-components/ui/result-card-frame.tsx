import {
    forwardRef,
    type CSSProperties,
    type ElementType,
    type HTMLAttributes,
} from 'react'
import { Card, CardFrame, CardPanel } from '@/features/core/ui/coss/card'
import { cn } from '@/features/core/ui/coss/lib/utils'
type ResultCardFrameProps = HTMLAttributes<HTMLElement> & {
    as?: ElementType
    $isFocused?: boolean
    $isSelected?: boolean
    $suppressFocusRing?: boolean
    $suppressHoverStyle?: boolean
    $viewMode?: 'list' | 'grid'
    $shouldShrink?: boolean
    $showShrinkOverflowIndicator?: boolean
    $showTouchShrinkOverflowIndicator?: boolean
    $isHeightBounded?: boolean
    $shouldTransitionHeight?: boolean
    $fixedCollapsedHeight?: number
    $maxExpandedHeight?: string
    $hasMedia?: boolean
    /** The card holds an editor, which brings its own surface and fills the card. */
    $isEditing?: boolean
    /** The card sits in a popup whose surface stands in for its own. */
    $isFrameless?: boolean
    $uploadProgress?: number
    $uploadStatus?: 'uploading' | 'failed' | 'complete'
}
export const ResultCardFrame = forwardRef<HTMLDivElement, ResultCardFrameProps>(
    (
        {
            as: Component = 'div',
            $isFocused,
            $isSelected,
            $suppressFocusRing,
            $suppressHoverStyle: _suppressHoverStyle,
            $viewMode,
            $shouldShrink: _shouldShrink,
            $showShrinkOverflowIndicator: _showShrinkOverflowIndicator,
            $showTouchShrinkOverflowIndicator:
                _showTouchShrinkOverflowIndicator,
            $isHeightBounded,
            $shouldTransitionHeight: _shouldTransitionHeight,
            $fixedCollapsedHeight,
            $maxExpandedHeight,
            $hasMedia,
            $isEditing,
            $isFrameless,
            $uploadProgress: _uploadProgress,
            $uploadStatus: _uploadStatus,
            className,
            style,
            children,
            ...props
        },
        ref,
    ) => {
        const focused = $isFocused && !$suppressFocusRing
        const height =
            $isHeightBounded && $fixedCollapsedHeight != null
                ? `${$fixedCollapsedHeight}px`
                : undefined
        const isMediaFrame = $hasMedia && $viewMode !== 'list'
        const isLongPressMenu =
            (props as Record<string, unknown>)[
                'data-result-card-long-press-menu'
            ] === 'true'
        if ($isEditing || $isFrameless) {
            return (
                <Component
                    {...props}
                    ref={ref}
                    className={cn(
                        'relative box-border flex min-w-0 flex-col break-inside-avoid',
                        $viewMode === 'list' && 'w-full',
                        !$isEditing && 'cursor-pointer gap-2 p-3',
                        className,
                    )}
                    style={style}
                >
                    {children}
                </Component>
            )
        }
        const FrameComponent = isMediaFrame ? CardFrame : Card
        return (
            <FrameComponent
                render={<Component />}
                {...props}
                ref={ref}
                className={cn(
                    'group/card relative box-border cursor-pointer items-stretch break-inside-avoid overflow-hidden',
                    $isSelected || focused ? 'border-ring' : '',
                    isLongPressMenu && 'select-none',
                    !isMediaFrame && 'before:bg-muted/72',
                    $viewMode === 'list' && 'w-full',
                    $viewMode === 'grid' && 'justify-start',
                    className,
                )}
                style={
                    {
                        height: height ?? 'auto',
                        minHeight: height ?? '0',
                        maxHeight: $maxExpandedHeight ?? 'none',
                        ...(isLongPressMenu
                            ? { WebkitTouchCallout: 'none' }
                            : undefined),
                        ...style,
                    } as CSSProperties
                }
            >
                <CardPanel
                    className={cn(
                        'flex min-h-0 min-w-0 flex-col gap-2',
                        isMediaFrame ? 'p-1' : 'p-3',
                    )}
                >
                    {children}
                </CardPanel>
            </FrameComponent>
        )
    },
)
