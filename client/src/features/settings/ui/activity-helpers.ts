import {
    getSearchPerformanceBucketShares,
    SEARCH_PERFORMANCE_BUCKET_LABELS,
} from '@app/common/features/search/performance-format'
import type { SearchPerformanceDistribution } from '@app/common/features/search/performance-types'

export function hasWeeklySpeedTrend(
    rows: ReadonlyArray<{ values: { you: unknown; everyone: unknown } }>,
): boolean {
    return (
        rows.filter((row) => row.values.you != null).length >= 2 ||
        rows.filter((row) => row.values.everyone != null).length >= 2
    )
}

export type SpeedShareRow = {
    bucket: string
    you: number | null
    everyone: number | null
}

/** One chart row for each speed bucket, with the share of each side's own total; a side without data is `null`. */
export function getSpeedShares(
    you: SearchPerformanceDistribution | null | undefined,
    everyone: SearchPerformanceDistribution | null | undefined,
): { rows: SpeedShareRow[]; hasYou: boolean; hasEveryone: boolean } {
    const youShares = getSearchPerformanceBucketShares(you)
    const everyoneShares = getSearchPerformanceBucketShares(everyone)
    return {
        rows: SEARCH_PERFORMANCE_BUCKET_LABELS.map((bucket, index) => ({
            bucket,
            you: youShares?.[index] ?? null,
            everyone: everyoneShares?.[index] ?? null,
        })),
        hasYou: youShares != null,
        hasEveryone: everyoneShares != null,
    }
}

/** The count with its noun, for example `1,204 searches`. */
export function formatCount(
    count: number,
    singular: string,
    plural: string,
): string {
    return `${count.toLocaleString()} ${count === 1 ? singular : plural}`
}

export function isWithinLastDays(iso: string, days: number): boolean {
    return Date.parse(iso) > Date.now() - days * 24 * 60 * 60 * 1000
}

export function formatDate(iso: string): string {
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
        Date.parse(iso),
    )
}

export function formatDateTime(iso: string): string {
    return new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
    }).format(Date.parse(iso))
}
