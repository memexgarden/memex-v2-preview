import { Spinner } from '@/features/core/ui/coss/spinner'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { FC } from 'react'

/**
 * The reader's frame while its code and document load. The document area
 * shows the same loading state, at the same place, as the reader page does
 * until the document renders; the notes column stays empty until the
 * sidebar shows its own loading state. On phones it stays blank: the
 * page's own frame appears once the reader loads.
 */
export const ContentViewerLoadingShell: FC = () => (
    <div className={cn('flex w-screen h-dvh overflow-hidden bg-background')}>
        <main
            className={cn(
                'relative flex-1 min-w-0 min-h-0 bg-card max-md:bg-background',
            )}
        >
            <div
                role="status"
                aria-label="Loading document"
                className={cn(
                    'absolute inset-0 grid place-items-center max-md:hidden',
                )}
            >
                <Spinner role="status" aria-label="Loading" />
            </div>
        </main>
        <aside
            aria-label="Notes sidebar"
            aria-busy="true"
            className={cn(
                'flex shrink-0 min-w-0 flex-col border-l bg-background max-md:hidden w-(--memex-reader-notes-width,410px)',
            )}
        />
    </div>
)
