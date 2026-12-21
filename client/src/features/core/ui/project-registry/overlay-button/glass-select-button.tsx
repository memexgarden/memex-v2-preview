import type { ComponentProps } from 'react'
import { SelectButton } from '@/features/core/ui/components/responsive-select'
import { cn } from '@/features/core/ui/coss/lib/utils'

// The enclosing glass group supplies the surface and border.
export function GlassSelectButton({
    className,
    ...props
}: ComponentProps<typeof SelectButton>) {
    return (
        <SelectButton
            {...props}
            className={cn(
                'rounded-full border-transparent bg-transparent shadow-none before:hidden dark:bg-transparent',
                className,
            )}
        />
    )
}
