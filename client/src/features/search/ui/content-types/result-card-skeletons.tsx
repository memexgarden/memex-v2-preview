import { Skeleton } from '@/features/core/ui/coss/skeleton'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { ResultCardViewMode } from '../result-cards/logic'

export const ResultCardTitleSkeleton = () => (
    <Skeleton
        data-testid="pending-import-title-skeleton"
        className="block h-4 w-4/5 max-w-full"
    />
)

export const ResultCardDescriptionSkeleton = ({
    viewMode,
}: {
    viewMode?: ResultCardViewMode
}) => (
    <div className="flex flex-col gap-2 min-w-0 w-full">
        <Skeleton
            data-testid="pending-import-skeleton-line"
            className={cn(
                'block h-4 max-w-full',
                viewMode === 'list' ? 'w-11/12' : 'w-full',
            )}
        />
        {viewMode !== 'list' && (
            <Skeleton
                data-testid="pending-import-skeleton-line"
                className="block h-4 w-5/6 max-w-full"
            />
        )}
    </div>
)

export const ResultCardMediaSkeleton = ({
    viewMode,
}: {
    viewMode?: ResultCardViewMode
}) => (
    <Skeleton
        data-testid="pending-import-media-skeleton"
        className={cn(
            'block w-full aspect-video',
            viewMode === 'list' && 'h-21 aspect-auto',
        )}
    />
)

export const ResultCardTagPillSkeleton = ({
    testId,
}: {
    testId?: string
} = {}) => (
    <Skeleton
        aria-hidden="true"
        data-testid={testId}
        className="block h-6 w-16 min-w-0 shrink-0"
    />
)
