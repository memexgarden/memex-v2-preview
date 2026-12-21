import type * as React from 'react'
import { Button, type ButtonProps } from '@/features/core/ui/coss/button'
import { Group } from '@/features/core/ui/coss/group'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    MOBILE_GLASS_BOTTOM_BUTTON_CLASS,
    MOBILE_GLASS_BOTTOM_SIZE_CLASS,
    MOBILE_GLASS_ROUND_CLASS,
    MOBILE_GLASS_SURFACE_CLASS,
    MOBILE_GLASS_TOP_BUTTON_CLASS,
    MOBILE_GLASS_TOP_SIZE_CLASS,
} from '@/features/core/ui/mobile-glass'

/**
 * `top-bar` and `bottom-bar` are the round 44px and 56px icon buttons of the
 * mobile bars. Other sizes keep the stock Button size for a glass button
 * that floats over content elsewhere.
 */
export type GlassButtonSize =
    | 'top-bar'
    | 'bottom-bar'
    | 'icon'
    | 'sm'
    | 'icon-xs'
    | 'xs'

export interface GlassButtonProps extends Omit<
    ButtonProps,
    'variant' | 'size'
> {
    size: GlassButtonSize
    /** `destructive` keeps the round shape and size but drops the glass surface. */
    variant?: 'outline' | 'destructive'
}

const STOCK_SIZE = {
    'top-bar': 'icon-lg',
    'bottom-bar': 'icon-xl',
    icon: 'icon',
    sm: 'sm',
    'icon-xs': 'icon-xs',
    xs: 'xs',
} as const satisfies Record<GlassButtonSize, ButtonProps['size']>

const GLASS_CLASS: Record<GlassButtonSize, string> = {
    'top-bar': MOBILE_GLASS_TOP_BUTTON_CLASS,
    'bottom-bar': MOBILE_GLASS_BOTTOM_BUTTON_CLASS,
    icon: MOBILE_GLASS_SURFACE_CLASS,
    sm: MOBILE_GLASS_SURFACE_CLASS,
    'icon-xs': MOBILE_GLASS_SURFACE_CLASS,
    xs: MOBILE_GLASS_SURFACE_CLASS,
}

const DESTRUCTIVE_CLASS: Record<GlassButtonSize, string> = {
    'top-bar': `${MOBILE_GLASS_ROUND_CLASS} ${MOBILE_GLASS_TOP_SIZE_CLASS}`,
    'bottom-bar': `${MOBILE_GLASS_ROUND_CLASS} ${MOBILE_GLASS_BOTTOM_SIZE_CLASS}`,
    icon: MOBILE_GLASS_ROUND_CLASS,
    sm: MOBILE_GLASS_ROUND_CLASS,
    'icon-xs': MOBILE_GLASS_ROUND_CLASS,
    xs: MOBILE_GLASS_ROUND_CLASS,
}

/** A stock coss Button with the RX-06 round glass look of the mobile bars. Reviewed: RX-06 */
export function GlassButton({
    size,
    variant = 'outline',
    className,
    ...props
}: GlassButtonProps): React.ReactElement {
    return (
        <Button
            {...props}
            variant={variant}
            size={STOCK_SIZE[size]}
            className={cn(
                variant === 'destructive'
                    ? DESTRUCTIVE_CLASS[size]
                    : GLASS_CLASS[size],
                className,
            )}
        />
    )
}

/** Defaults to the 44px title pill. Switching between search and plain keeps the input mounted. */
export function GlassGroup({
    variant = 'top-bar',
    className,
    ...props
}: React.ComponentProps<typeof Group> & {
    variant?: 'plain' | 'top-bar' | 'search'
}): React.ReactElement {
    return (
        <Group
            {...props}
            className={cn(
                variant !== 'plain' && MOBILE_GLASS_SURFACE_CLASS,
                variant === 'top-bar' &&
                    'h-11 items-center justify-center border px-4',
                variant === 'search' &&
                    'h-14 items-center border ps-3.5 focus-within:border-ring',
                className,
            )}
        />
    )
}
