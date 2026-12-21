import type { SearchActivityLogicState } from '@/features/settings/ui/activity-logic'
import {
    SEARCH_PERFORMANCE_HISTOGRAM_BOUNDS_MS,
    type SearchPerformanceSpeedTrends,
    type SearchPerformanceDistribution,
} from '@app/common/features/search/performance-types'

const dayMs = 86400000
const end = Date.UTC(2026, 10, 30)
const dates = (length: number, step: number) =>
    Array.from({ length }, (_, i) =>
        new Date(end - (length - 1 - i) * step).toISOString(),
    )
const days = dates(30, dayMs).map((date) => date.slice(0, 10))
const weeks = dates(4, 7 * dayMs).map((date) => date.slice(0, 10))
const slots = dates(144, 600000)
function distributionFor(base: number): SearchPerformanceDistribution {
    const bounds = SEARCH_PERFORMANCE_HISTOGRAM_BOUNDS_MS
    const samples = Array.from({ length: 100 }, (_, i) =>
        Math.round(base * (0.6 + i / 125 + 0.9 * (i / 100) ** 5)),
    )
    const histogram = Array<number>(bounds.length + 1).fill(0)
    for (const sample of samples) {
        const index = bounds.findIndex((bound) => sample < bound)
        histogram[index < 0 ? bounds.length : index]++
    }
    return {
        count: samples.length,
        p50Ms: samples[49],
        p75Ms: samples[74],
        p90Ms: samples[89],
        p95Ms: samples[94],
        histogram,
    }
}

function trend(base: number, personal: boolean) {
    function series(keys: string[]) {
        const medians: Record<string, number> = {}
        const ranges: Record<string, [number, number]> = {}
        keys.forEach((key, i) => {
            if (personal && keys === days && [6, 8, 21].includes(i)) return
            const t = (i / keys.length) * 10
            const variation = personal
                ? 0.14 * Math.sin(t * 2) + 0.06 * Math.cos(t * 4.5)
                : 0.09 * Math.cos(t * 1.5) + 0.04 * Math.sin(t * 3)
            const value = Math.round(
                base * (1 + variation + 0.18 * (1 - i / keys.length)),
            )
            medians[key] = value
            ranges[key] = [Math.round(value * 0.83), Math.round(value * 1.22)]
        })
        return { medians, ranges }
    }
    const daily = series(days),
        weekly = series(weeks),
        hourly = series(slots)
    return {
        distribution: distributionFor(base),
        weeklyMedians: weekly.medians,
        weeklyRanges: weekly.ranges,
        dailyMedians: daily.medians,
        dailyRanges: daily.ranges,
        slotMedians: hourly.medians,
        slotRanges: hourly.ranges,
    }
}

function speedTrends(scale: number): SearchPerformanceSpeedTrends {
    const actions = (base: number) => ({
        page1: trend(base * scale, scale === 1),
        page2: trend(base * scale * 0.72, scale === 1),
        filters: trend(base * scale * 0.86, scale === 1),
    })
    return {
        days,
        weeks,
        slots,
        byMode: { browse: actions(285), text: actions(460), ai: actions(1460) },
    }
}

function summaryFor(scale: number) {
    return {
        overall: distributionFor(460 * scale),
        byMode: {
            browse: distributionFor(285 * scale),
            text: distributionFor(460 * scale),
            ai: distributionFor(1460 * scale),
        },
        speedTrends: speedTrends(scale),
    }
}
export const sampleActivity: SearchActivityLogicState = {
    speedMode: 'text',
    speedPeriod: 'days',
    speedAction: 'page1',
    loadSummaryState: 'success',
    loadSummaryError: null,
    summary: {
        windowDays: 30,
        trackedSince: days[0],
        user: {
            searchCount: 300,
            countsByMode: { text: 100, ai: 100, browse: 100 },
            countsByTrigger: {
                submit: 140,
                'filter-change': 40,
                paginate: 30,
                refresh: 20,
                'page-load': 70,
            },
            ...summaryFor(1),
        },
        global: {
            computedAt: days[29],
            windowDays: 30,
            userCount: 80,
            ...summaryFor(1.6),
            userMedians: distributionFor(720),
            savedItems: {
                totalCount: 800,
                activeUserCount: 80,
                medianPerActiveUser: 10,
                percentiles: [],
            },
        },
        queryHistory: {
            rawEventCount: 200,
            deduplicatedCount: 180,
            deduplicatedCountsByMode: { text: 90, ai: 90 },
            firstSearchAt: days[0],
        },
        savedItems: { userCount: 40, userPercentile: 70 },
    },
    recentSearches: [
        {
            id: 'forms',
            query: 'Which of my saved articles explain how to make validation errors accessible to screen reader users?',
            mode: 'ai',
            searchedAt: slots[142],
            lastActivityAt: slots[142],
            refinementCount: 1,
            resultCount: 6,
            resultsPaintedMs: 1420,
        },
        {
            id: 'labels',
            query: 'Form labels',
            mode: 'text',
            searchedAt: slots[136],
            lastActivityAt: slots[136],
            refinementCount: 0,
            resultCount: 4,
            resultsPaintedMs: 380,
        },
    ],
    hasMoreRecentSearches: false,
    loadRecentSearchesState: 'success',
    loadRecentSearchesError: null,
}
