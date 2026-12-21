import { Card, CardPanel } from '@/features/core/ui/coss/card'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { cn } from '@/features/core/ui/coss/lib/utils'

/** Placeholder for a shared library entry while it loads from a visited link. */
export function OptimisticLibraryEntrySkeleton() {
    return (
        <div
            className={cn(
                'w-full max-w-270 min-h-dvh mx-auto pt-3 px-6 pb-6 box-border relative z-1',
            )}
        >
            <div className={cn('flex flex-col gap-4')}>
                <Card className={cn('w-full max-w-170')}>
                    <CardPanel>
                        <Skeleton className={cn('w-2/5 h-5')} />
                        <Skeleton className={cn('w-full h-19.5')} />
                        <div
                            className={cn(
                                'flex items-center gap-2.5 flex-wrap',
                            )}
                        >
                            <Skeleton className={cn('w-8.5 h-7')} />
                            <Skeleton className={cn('w-8.5 h-7')} />
                            <Skeleton className={cn('w-11 h-7')} />
                            <Skeleton className={cn('w-7 h-7')} />
                            <Skeleton className={cn('w-7 h-7')} />
                            <Skeleton className={cn('w-7 h-7')} />
                            <Skeleton className={cn('w-13 h-7')} />
                        </div>
                    </CardPanel>
                </Card>
                <Card className={cn('w-full max-w-170 min-h-22 mx-auto')} />
                <Card className={cn('w-full max-w-170 min-h-22 mx-auto')} />
                <div
                    className={cn(
                        'flex items-center justify-center py-2 px-0',
                        undefined,
                    )}
                >
                    <Spinner />
                </div>
            </div>
        </div>
    )
}
