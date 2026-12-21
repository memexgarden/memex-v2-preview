import { cva, type VariantProps } from 'class-variance-authority'
import type * as React from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'

export const tileVariants = cva('gap-6 rounded-3xl bg-muted/60', {
    defaultVariants: {
        size: 'default',
    },
    variants: {
        size: {
            default: 'p-6 sm:p-8',
            compact: 'p-4 sm:p-8',
            // Steps up with its @container parent, not the viewport, for tiles
            // in a grid whose width differs from the window.
            container: 'p-6 @min-5xl:p-8',
        },
    },
})

export interface TileProps extends React.ComponentProps<'div'> {
    size?: VariantProps<typeof tileVariants>['size']
}

/**
 * Soft muted surface for landing page feature tiles and callout panels.
 * Supplies `gap-6` so callers that lay children out with `flex` or `grid`
 * do not pass spacing overrides at the call site.
 */
export function Tile({
    className,
    size,
    ...props
}: TileProps): React.ReactElement {
    return (
        <div
            {...props}
            data-slot="tile"
            className={cn(tileVariants({ className, size }))}
        />
    )
}
