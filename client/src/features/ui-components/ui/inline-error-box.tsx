import { cn } from '@/features/core/ui/coss/lib/utils'

import { forwardRef, type HTMLAttributes } from 'react'

type InlineErrorBoxProps = HTMLAttributes<HTMLDivElement>
export const InlineErrorBox = forwardRef<HTMLDivElement, InlineErrorBoxProps>(
    function InlineErrorBox(props, ref) {
        return (
            <div
                ref={ref}
                className={cn(
                    'w-full p-4 border border-destructive bg-background text-destructive text-sm whitespace-pre-wrap break-words box-border',
                    undefined,
                )}
                {...props}
            />
        )
    },
)
