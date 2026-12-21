import type { ComponentProps } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'

export const CHAT_FONT_FAMILY =
    '-apple-system, BlinkMacSystemFont, "Inter Variable", "Segoe UI", system-ui, sans-serif'

export const CHAT_TYPOGRAPHY_STYLE = {
    fontFamily: CHAT_FONT_FAMILY,
    '--font-composer': CHAT_FONT_FAMILY,
}

export function ComposerSurface({
    className,
    children,
    style,
    ...props
}: ComponentProps<'div'>) {
    return (
        <div
            data-slot="composer-shell"
            className={cn(
                '@container/composer-surface group/composer-surface relative isolate mx-auto w-full min-w-0 max-w-184',
                'before:pointer-events-none before:absolute before:inset-0 before:z-0 before:rounded-2xl before:bg-card/95 before:backdrop-blur-xl before:backdrop-saturate-150',
                className,
            )}
            style={{ ...CHAT_TYPOGRAPHY_STYLE, ...style }}
            {...props}
        >
            <div
                data-slot="composer-host"
                className="relative z-10 w-full rounded-2xl shadow-xs/5 after:pointer-events-none after:absolute after:inset-0 after:rounded-2xl after:border after:border-border dark:shadow-none"
            >
                <div
                    data-chat-composer-main-surface="true"
                    className="relative z-10 rounded-2xl p-0.5 bg-input/32"
                >
                    {children}
                </div>
            </div>
        </div>
    )
}
