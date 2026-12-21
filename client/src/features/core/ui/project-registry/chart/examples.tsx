import {
    Card,
    CardDescription,
    CardHeader,
    CardPanel,
    CardTitle,
} from '@/features/core/ui/coss/card'
import {
    BarChart,
    LineChart,
} from '@/features/core/ui/project-registry/chart/chart'

const SPEED_BUCKETS = [
    { bucket: 'Under 250 ms', you: 6, everyone: 4 },
    { bucket: '250–500 ms', you: 18, everyone: 12 },
    { bucket: '0.5–1 s', you: 31, everyone: 24 },
    { bucket: '1–2 s', you: 22, everyone: 27 },
    { bucket: '2–4 s', you: 12, everyone: 17 },
    { bucket: '4–8 s', you: 7, everyone: 10 },
    { bucket: '8–16 s', you: 3, everyone: 4 },
    { bucket: 'Over 16 s', you: 1, everyone: 2 },
]

const DAILY_SPEEDS = [
    { day: '2026-11-12', p50: 840, p90: 2900 },
    { day: '2026-11-13', p50: 910, p90: 3100 },
    { day: '2026-11-14', p50: 780, p90: 2600 },
    { day: '2026-11-15', p50: 1020, p90: 3600 },
    { day: '2026-11-16', p50: null, p90: null },
    { day: '2026-11-17', p50: 870, p90: 2800 },
    { day: '2026-11-18', p50: 760, p90: 2500 },
    { day: '2026-11-19', p50: 820, p90: 2700 },
    { day: '2026-11-20', p50: 690, p90: 2300 },
    { day: '2026-11-21', p50: 730, p90: 2400 },
    { day: '2026-11-22', p50: 650, p90: 2100 },
    { day: '2026-11-23', p50: 700, p90: 2250 },
    { day: '2026-11-24', p50: 620, p90: 1900 },
    { day: '2026-11-25', p50: 640, p90: 2000 },
]

function formatDay(day: string): string {
    return new Date(`${day}T00:00:00`).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
    })
}

/** The `/components` gallery section for the project-registry charts. */
export function ChartExamples() {
    return (
        <section aria-label="Chart">
            <Card>
                <CardHeader>
                    <CardTitle>
                        <h2>Chart</h2>
                    </CardTitle>
                    <CardDescription>
                        BarChart and LineChart on the shadcn chart, h-64 tall at
                        any width. BarChart draws one row for each category,
                        with its name on the left. Each series takes a stock
                        colour from --chart-1 to --chart-5. The value axis shows
                        each of its ticks. The tooltip has the coss tooltip
                        look, and formatValue and formatCategory set the text of
                        the axes and the tooltip. A null value leaves a gap.
                    </CardDescription>
                </CardHeader>
                <CardPanel className="flex flex-col gap-6">
                    <BarChart
                        label="Share of searches by speed"
                        description="Percent of your searches and of all searches in each speed range"
                        data={SPEED_BUCKETS}
                        categoryKey="bucket"
                        series={[
                            { key: 'you', label: 'You', color: 1 },
                            { key: 'everyone', label: 'Everyone', color: 2 },
                        ]}
                        formatValue={(value) => `${value}%`}
                    />
                    <LineChart
                        label="Search speed per day"
                        description="Median and 90th percentile search time for each day"
                        data={DAILY_SPEEDS}
                        categoryKey="day"
                        series={[
                            { key: 'p50', label: 'Median', color: 1 },
                            { key: 'p90', label: '90th percentile', color: 2 },
                        ]}
                        formatValue={(value) => `${value} ms`}
                        formatCategory={formatDay}
                    />
                </CardPanel>
            </Card>
        </section>
    )
}
