import {
    Accordion,
    AccordionItem,
    AccordionPanel,
    AccordionTrigger,
} from '@/features/core/ui/coss/accordion'
import { Empty, EmptyDescription } from '@/features/core/ui/coss/empty'
import {
    Tabs,
    TabsList,
    TabsPanel,
    TabsTab,
} from '@/features/core/ui/coss/tabs'
import {
    ToggleGroup,
    ToggleGroupItem,
} from '@/features/core/ui/coss/toggle-group'
import {
    BarChart,
    RangeLineChart,
    type RangeChartRow,
} from '@/features/core/ui/project-registry/chart/chart'
import {
    formatSearchPerformanceDuration,
    formatSearchPerformancePercent,
    SEARCH_PERFORMANCE_MODE_LABELS,
} from '@app/common/features/search/performance-format'
import {
    SEARCH_PERFORMANCE_SPEED_ACTIONS,
    type SearchPerformanceMode,
    type SearchPerformanceSpeedAction,
    type SearchPerformanceSpeedPeriod,
    type SearchPerformanceSpeedTrends,
} from '@app/common/features/search/performance-types'
import type { SearchActivityLogicState } from '../activity-logic'
import { getSpeedShares, hasWeeklySpeedTrend } from '../activity-helpers'
import { ActivitySection, SectionError, SectionLoading } from './activity-parts'

const MODES = ['browse', 'text', 'ai'] as const
const ACTION_LABELS = {
    page1: 'Page 1',
    page2: 'Page 2',
    filters: 'Filters',
} satisfies Record<SearchPerformanceSpeedAction, string>

const ACTION_DESCRIPTIONS = {
    page1: 'Initial results, excluding filter changes.',
    page2: 'Loading the second page of results.',
    filters: 'Updating filters without changing the query.',
} satisfies Record<SearchPerformanceSpeedAction, string>

const YOU = { key: 'you', label: 'You', color: 1 } as const
const EVERYONE = { key: 'everyone', label: 'Everyone', color: 2 } as const

const SLOT_MS = 10 * 60 * 1000

type SpeedSeriesKey = typeof YOU.key | typeof EVERYONE.key

function speed(
    value: number | null | undefined,
    range: readonly [number, number] | null | undefined,
): { value: number; range: readonly [number, number] | null } | undefined {
    return value == null ? undefined : { value, range: range ?? null }
}

function formatDay(day: number): string {
    return new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
    }).format(new Date(day))
}

function formatTime(time: number): string {
    return new Intl.DateTimeFormat(undefined, {
        hour: 'numeric',
        minute: '2-digit',
    }).format(new Date(time))
}

export function SpeedSection({
    state,
    onModeChange,
    onActionChange,
    onPeriodChange,
}: {
    state: SearchActivityLogicState
    onModeChange: (value: unknown) => void
    onActionChange: (value: unknown) => void
    onPeriodChange: (values: readonly unknown[]) => void
}) {
    const { summary, speedMode, speedAction, speedPeriod } = state
    const personal = summary?.user.speedTrends
    const global = summary?.global?.speedTrends
    return (
        <ActivitySection
            id="settings-activity-speed"
            title="Search speed"
            description="Time from your action until results appear on screen. See the last 24 hours, the last 30 days or the last four complete weeks."
        >
            {personal ? (
                <Tabs value={speedMode} onValueChange={onModeChange}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <TabsList aria-label="Search type" size="sm">
                            {MODES.map((mode) => (
                                <TabsTab key={mode} value={mode}>
                                    {mode === 'ai'
                                        ? 'AI search'
                                        : SEARCH_PERFORMANCE_MODE_LABELS[mode]}
                                </TabsTab>
                            ))}
                        </TabsList>
                        <ToggleGroup
                            value={[speedPeriod]}
                            aria-label="Chart period"
                            variant="outline"
                            size="sm"
                            onValueChange={onPeriodChange}
                        >
                            <ToggleGroupItem
                                value="24h"
                                aria-label="Searches in the last 24 hours"
                            >
                                24h
                            </ToggleGroupItem>
                            <ToggleGroupItem
                                value="days"
                                aria-label="Median per day"
                            >
                                Days
                            </ToggleGroupItem>
                            <ToggleGroupItem
                                value="weeks"
                                aria-label="Median per week"
                            >
                                Weeks
                            </ToggleGroupItem>
                        </ToggleGroup>
                    </div>
                    {MODES.map((mode) => (
                        <TabsPanel key={mode} value={mode} className="min-w-0">
                            <Tabs
                                value={speedAction}
                                onValueChange={onActionChange}
                            >
                                <TabsList
                                    aria-label="Search action"
                                    size="sm"
                                    variant="underline"
                                >
                                    {SEARCH_PERFORMANCE_SPEED_ACTIONS.map(
                                        (action) => (
                                            <TabsTab
                                                key={action}
                                                value={action}
                                            >
                                                {ACTION_LABELS[action]}
                                            </TabsTab>
                                        ),
                                    )}
                                </TabsList>
                                {SEARCH_PERFORMANCE_SPEED_ACTIONS.map(
                                    (action) => (
                                        <TabsPanel
                                            key={action}
                                            value={action}
                                            className="min-w-0"
                                        >
                                            <SpeedDetails
                                                mode={mode}
                                                action={action}
                                                period={speedPeriod}
                                                personal={personal}
                                                global={global}
                                            />
                                        </TabsPanel>
                                    ),
                                )}
                            </Tabs>
                        </TabsPanel>
                    ))}
                </Tabs>
            ) : summary || state.loadSummaryState === 'error' ? (
                <SectionError message="Your search speed trends could not be loaded." />
            ) : (
                <SectionLoading label="Loading your search speeds" />
            )}
        </ActivitySection>
    )
}

function SpeedDetails({
    mode,
    action,
    period,
    personal,
    global,
}: {
    mode: SearchPerformanceMode
    action: SearchPerformanceSpeedAction
    period: SearchPerformanceSpeedPeriod
    personal: SearchPerformanceSpeedTrends
    global?: SearchPerformanceSpeedTrends
}) {
    const you = personal.byMode[mode]?.[action]
    const everyone = global?.byMode[mode]?.[action]
    const last24h = period === '24h'
    const daily = period === 'days'
    const lastWeek = personal.weeks.at(-1)
    const weeklyRows = personal.weeks.map((week) => ({
        x: Date.parse(week),
        values: {
            you: speed(you?.weeklyMedians[week], you?.weeklyRanges?.[week]),
            everyone: speed(
                everyone?.weeklyMedians[week],
                everyone?.weeklyRanges?.[week],
            ),
        },
    }))
    const hasTrend = hasWeeklySpeedTrend(weeklyRows)
    const today = personal.today
    const slots = personal.slots ?? []
    const rows: RangeChartRow<SpeedSeriesKey>[] = last24h
        ? slots.map((slot) => ({
              x: Date.parse(slot),
              values: {
                  you: speed(you?.slotMedians?.[slot], you?.slotRanges?.[slot]),
                  everyone: speed(
                      everyone?.slotMedians?.[slot],
                      everyone?.slotRanges?.[slot],
                  ),
              },
          }))
        : daily
          ? (personal.days ?? []).map((day) => ({
                x: Date.parse(day),
                values: {
                    you: speed(
                        you?.dailyMedians?.[day],
                        you?.dailyRanges?.[day],
                    ),
                    everyone: speed(
                        everyone?.dailyMedians?.[day],
                        everyone?.dailyRanges?.[day],
                    ),
                },
            }))
          : hasTrend
            ? weeklyRows
            : today
              ? [
                    {
                        x: Date.parse(today),
                        values: {
                            you: speed(you?.todayMedianMs, null),
                            everyone: speed(
                                global?.today === today
                                    ? everyone?.todayMedianMs
                                    : null,
                                null,
                            ),
                        },
                    },
                ]
              : []
    const points = last24h
        ? (you?.searches ?? []).map(([occurredAt, ms]) => ({
              x: Date.parse(occurredAt),
              y: ms,
              series: YOU.key,
          }))
        : []
    const trendSeries = [YOU, EVERYONE].filter(
        ({ key }) =>
            rows.some((row) => row.values[key] != null) ||
            points.some((point) => point.series === key),
    )
    const firstSlot = rows[0]?.x
    const lastSlot = rows.at(-1)?.x
    const slotDomain =
        last24h && firstSlot != null && lastSlot != null
            ? ([firstSlot, lastSlot + SLOT_MS] as const)
            : undefined
    const xTicks = last24h
        ? rows
              .map((row) => row.x)
              .filter((x) => {
                  const date = new Date(x)
                  return date.getMinutes() === 0 && date.getHours() % 3 === 0
              })
        : rows.map((row) => row.x)
    const sameWindow = global?.weeks.at(-1) === lastWeek
    const shares = getSpeedShares(
        you?.distribution,
        sameWindow ? everyone?.distribution : null,
    )
    // The latest 10-minute slot is mostly empty, so 24h shows the latest slot with searches.
    const latest = last24h
        ? rows.findLast((row) => row.values.you != null)?.values
        : rows.at(-1)?.values

    return (
        <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
                {ACTION_DESCRIPTIONS[action]}
            </p>
            <dl
                className="grid grid-cols-2 gap-4"
                aria-label={
                    last24h
                        ? 'Median speed in the latest 10 minutes with searches'
                        : hasTrend && !daily
                          ? 'Median speed in the latest complete week'
                          : 'Median speed today'
                }
            >
                {[YOU, EVERYONE].map(({ key, label }) => {
                    const value = latest?.[key]?.value
                    return (
                        <div key={key}>
                            <dt className="text-sm text-muted-foreground">
                                {label}
                            </dt>
                            <dd className="text-lg font-medium tabular-nums">
                                {value == null
                                    ? '–'
                                    : formatSearchPerformanceDuration(value)}
                            </dd>
                        </div>
                    )
                })}
            </dl>
            {trendSeries.length > 0 ? (
                <RangeLineChart
                    label={
                        last24h
                            ? 'Search speed in the last 24 hours'
                            : daily
                              ? 'Daily median search speed'
                              : hasTrend
                                ? 'Weekly median search speed'
                                : 'Today’s median search speed'
                    }
                    description={
                        last24h
                            ? 'Each dot is one of your searches. Lines show the median of each 10 minutes with searches, the band the 10th to 90th percentile.'
                            : daily
                              ? 'Lines show the median of each day, the band the 10th to 90th percentile. Lines connect measured days across gaps.'
                              : hasTrend
                                ? 'Lines show the median of each week, the band the 10th to 90th percentile. Lines connect measured weeks across gaps.'
                                : 'A single day’s median, shown because there is not enough data for a weekly trend.'
                    }
                    data={rows}
                    series={trendSeries}
                    rangeLabel="10–90%"
                    points={points}
                    connectGaps
                    xDomain={slotDomain}
                    xTicks={xTicks}
                    formatX={last24h ? formatTime : formatDay}
                    formatValue={formatSearchPerformanceDuration}
                />
            ) : (
                <Empty>
                    <EmptyDescription>
                        {last24h
                            ? 'No measured searches in the last 24 hours.'
                            : daily
                              ? 'No measured searches in the last 30 days.'
                              : 'No snapshot for today and not enough data for a weekly trend yet.'}
                    </EmptyDescription>
                </Empty>
            )}
            {hasTrend && period === 'weeks' && global && (
                <p className="text-sm text-muted-foreground">
                    {sameWindow
                        ? 'Lines connect weeks with enough data.'
                        : 'The latest week for Everyone will appear after the next daily update.'}
                </p>
            )}
            {(shares.hasYou || shares.hasEveryone) && (
                <Accordion>
                    <AccordionItem value="distribution">
                        <AccordionTrigger>Speed distribution</AccordionTrigger>
                        <AccordionPanel>
                            <BarChart
                                label="Share of searches by speed"
                                description="Each bar is a share of its own side’s measured searches in the last four complete weeks."
                                data={shares.rows}
                                categoryKey="bucket"
                                series={[
                                    ...(shares.hasYou ? [YOU] : []),
                                    ...(shares.hasEveryone ? [EVERYONE] : []),
                                ]}
                                formatValue={formatSearchPerformancePercent}
                            />
                        </AccordionPanel>
                    </AccordionItem>
                </Accordion>
            )}
        </div>
    )
}
