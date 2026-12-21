import { cva, type VariantProps } from 'class-variance-authority'
import type * as React from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'

export const featureTitleVariants = cva('font-heading tracking-tight', {
    defaultVariants: {
        size: 'default',
    },
    variants: {
        size: {
            // Each size keeps the weight its landing heading had: `lg` uses the
            // heading font's regular weight.
            default: 'text-2xl font-medium',
            lg: 'text-balance text-2xl sm:text-3xl',
        },
    },
})

export interface FeatureTitleProps extends React.ComponentProps<'h3'> {
    /** The heading level; `h3` unless the page outline needs another. */
    level?: 'h2' | 'h3' | 'h4'
    size?: VariantProps<typeof featureTitleVariants>['size']
}

/**
 * Display heading for landing page tiles and pricing cards, larger than the
 * stock CardTitle so it reads as a section feature, not a panel label.
 */
export function FeatureTitle({
    className,
    size,
    level: Heading = 'h3',
    ...props
}: FeatureTitleProps): React.ReactElement {
    return (
        <Heading
            {...props}
            data-slot="feature-title"
            className={cn(featureTitleVariants({ className, size }))}
        />
    )
}
