import { Card, CardPanel } from '@/features/core/ui/coss/card'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { cn } from '@/features/core/ui/coss/lib/utils'

export function OptimisticSearchScopeSkeleton() {
    return (
        <div
            className={cn(
                'w-full max-w-270 mx-auto pt-3 px-6 pb-6 box-border relative z-1 flex flex-col gap-4',
            )}
        >
            <Card className={cn('w-full max-w-150 mx-auto')}>
                <CardPanel>
                    <div className={cn('flex items-center gap-2.5 flex-wrap')}>
                        <Skeleton className={cn('w-15.5 h-7')} />
                        <Skeleton className={cn('w-14.5 h-7')} />
                        <Skeleton className={cn('w-12 h-7')} />
                    </div>
                    <Skeleton className={cn('w-2/3 h-5')} />
                </CardPanel>
            </Card>
            <div className={cn('w-full max-w-150 mx-auto flex flex-col gap-4')}>
                <Card className={cn('w-full max-w-170 min-h-22 mx-auto')} />
                <Card className={cn('w-full max-w-170 min-h-22 mx-auto')} />
                <div
                    className={cn('flex items-center justify-center py-2 px-0')}
                >
                    <Spinner />
                </div>
            </div>
        </div>
    )
}
