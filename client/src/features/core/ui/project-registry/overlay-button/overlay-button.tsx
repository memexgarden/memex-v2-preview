import type * as React from 'react'
import { Badge, type BadgeProps } from '@/features/core/ui/coss/badge'
import { Button, type ButtonProps } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'

export interface OverlayButtonProps extends Omit<ButtonProps, 'variant'> {
    /** `ghost` stays the stock ghost Button, for controls outside the overlay. */
    variant?: 'outline' | 'ghost'
}

/**
 * A Button that floats over content on hover (result card actions,
 * transcript row actions). The outline variant keeps the popover surface while
 * hovered or pressed so the content under it does not show through.
 */
export function OverlayButton({
    variant = 'outline',
    className,
    ...props
}: OverlayButtonProps): React.ReactElement {
    return (
        <Button
            variant={variant}
            className={cn(
                variant === 'outline' &&
                    'dark:bg-popover hover:bg-popover dark:hover:bg-popover data-pressed:bg-popover dark:data-pressed:bg-popover hover:border-ring hover:shadow-md',
                className,
            )}
            {...props}
        />
    )
}

export interface OverlayBadgeProps extends Omit<BadgeProps, 'variant'> {
    /** Over media the dark theme takes the popover surface, so the media does not show through. */
    isOverMedia: boolean
}

/** An outline Badge for status over a card's media (date, Saving). */
export function OverlayBadge({
    isOverMedia,
    className,
    ...props
}: OverlayBadgeProps): React.ReactElement {
    return (
        <Badge
            variant="outline"
            className={cn(isOverMedia && 'dark:bg-popover', className)}
            {...props}
        />
    )
}
