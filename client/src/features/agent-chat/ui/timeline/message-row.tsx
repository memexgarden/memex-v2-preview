import type { ComponentProps } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'

export function TimelineMessageRow({
    align,
    className,
    ...props
}: ComponentProps<'article'> & { align: 'start' | 'end' }) {
    return (
        <article
            data-slot="chat-message"
            data-align={align}
            className={cn(
                'group/message relative mx-auto w-full min-w-0 max-w-184 scroll-m-8 px-3 py-4 outline-none sm:px-6',
                className,
            )}
            {...props}
        />
    )
}

export function TimelineMessageContent(props: ComponentProps<'div'>) {
    return <div className="flex min-w-0 flex-col" {...props} />
}
