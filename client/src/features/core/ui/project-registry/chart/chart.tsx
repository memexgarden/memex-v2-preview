import type React from 'react'
import * as Recharts from 'recharts'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    ChartContainer,
    ChartLegend,
    ChartLegendContent,
    ChartTooltip,
    ChartTooltipContent,
    type ChartConfig,
} from '@/features/core/ui/vendor/shadcn/chart'

/** A stock chart colour token: `1` is `--chart-1`, up to `--chart-5`. */
export type ChartColor = 1 | 2 | 3 | 4 | 5

export interface ChartSeries<Key extends string> {
    /** Key of the series value in each data row. */
    key: Key
    /** Name of the series in the legend and the tooltip. */
    label: string
    color: ChartColor
}

export interface ChartProps<Category extends string, Key extends string> {
    /** Accessible name of the chart. */
    label: string
    /** Accessible description, for example what the values measure. */
    description?: string
    /** One row for each category: its name and one value for each series. `null` leaves a gap. */
    data: ReadonlyArray<Record<Category, string> & Record<Key, number | null>>
    /** Key of the category name in each row: a row label of a BarChart, an x-axis label of a LineChart. */
    categoryKey: Category
    series: ReadonlyArray<ChartSeries<Key>>
    /** Text for a value on the value axis and in the tooltip, for example with its unit. */
    formatValue?: (value: number) => string
    /** Text for a category on its axis and in the tooltip. */
    formatCategory?: (category: string) => string
    /**
     * Layout classes only. A chart is `h-64` tall, whatever its width, and as
     * wide as its column; a height class such as `h-80` replaces the default.
     */
    className?: string
}

// The shadcn container is a 16:9 box, which grows with the column; a fixed height does not.
const CONTAINER_CLASS = 'aspect-auto h-64 tabular-nums'

const AXIS_TICK = { className: 'fill-foreground/70!' }

// Every tick of the value axis shows, so its steps look even. Recharts picks five round
// steps, which fit in the fixed chart height and, as labels, in a 390 px wide column.
const VALUE_AXIS_PROPS = {
    tick: AXIS_TICK,
    type: 'number',
    tickLine: false,
    axisLine: false,
    interval: 0,
} as const

const TREND_PROPS = {
    type: 'monotoneX',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    activeDot: { r: 4, stroke: 'var(--background)', strokeWidth: 2 },
} as const

const TREND_FILL_OPACITY = 0.12

const TOOLTIP_CLASS =
    'rounded-md border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md/5'

function seriesColor(color: ChartColor): string {
    return `var(--chart-${color})`
}

// Labels only: a colour in the config would make the shadcn chart inject a <style> element.
function seriesConfig<Key extends string>(
    series: ReadonlyArray<ChartSeries<Key>>,
): ChartConfig {
    return Object.fromEntries(
        series.map((item) => [item.key, { label: item.label }]),
    )
}

// Recharts sorts legend and tooltip items by name; keep the order of `series`.
function seriesOrder<Key extends string>(
    series: ReadonlyArray<ChartSeries<Key>>,
): (item: { dataKey?: unknown }) => number {
    const keys: string[] = series.map((item) => item.key)
    return (item) => keys.indexOf(String(item.dataKey))
}

function tooltip(
    order: (item: { dataKey?: unknown; name?: unknown }) => number,
    formatValue: ((value: number) => string) | undefined,
    formatCategory: ((category: string) => string) | undefined,
    cursor: React.SVGProps<SVGElement> = {
        className: 'stroke-muted-foreground!',
        strokeWidth: 1,
        strokeOpacity: 0.6,
    },
): React.ReactElement {
    return (
        <ChartTooltip
            cursor={cursor}
            isAnimationActive={false}
            content={({ active, payload, label }) => (
                <ChartTooltipContent
                    active={active}
                    // Formatted here: the shadcn tooltip hands a non-string label to
                    // labelFormatter as the series name, so a numeric x would format "You".
                    label={
                        formatCategory && label != null
                            ? formatCategory(String(label))
                            : label
                    }
                    // The shadcn row has no gap between a series name and its value, so a long
                    // name touches the value. An en space before the value keeps them apart.
                    payload={[...payload]
                        .sort((a, b) => order(a) - order(b))
                        .map((item) =>
                            typeof item.value === 'number'
                                ? {
                                      ...item,
                                      value: `\u2002${formatValue ? formatValue(item.value) : item.value.toLocaleString()}`,
                                  }
                                : isRange(item.value)
                                  ? {
                                        ...item,
                                        value: `\u2002${item.value.map((value) => (formatValue ? formatValue(value) : value.toLocaleString())).join('–')}`,
                                    }
                                  : item,
                        )}
                    className={TOOLTIP_CLASS}
                />
            )}
        />
    )
}

function isRange(value: unknown): value is readonly [number, number] {
    return (
        Array.isArray(value) &&
        value.length === 2 &&
        value.every((item) => typeof item === 'number')
    )
}

/**
 * Horizontal bars: one row for each category, with its name on the left, and one bar for each
 * series; with a tooltip and a legend. Rows keep long category names readable in a narrow column.
 */
export function BarChart<Category extends string, Key extends string>({
    label,
    description,
    data,
    categoryKey,
    series,
    formatValue,
    formatCategory,
    className,
}: ChartProps<Category, Key>): React.ReactElement {
    return (
        <ChartContainer
            config={seriesConfig(series)}
            className={cn(CONTAINER_CLASS, className)}
        >
            <Recharts.BarChart
                data={data}
                layout="vertical"
                title={label}
                desc={description}
                margin={{ right: 12 }}
            >
                <Recharts.CartesianGrid horizontal={false} />
                <Recharts.XAxis
                    {...VALUE_AXIS_PROPS}
                    tickMargin={8}
                    tickFormatter={formatValue}
                />
                <Recharts.YAxis
                    tick={AXIS_TICK}
                    type="category"
                    dataKey={categoryKey}
                    width="auto"
                    tickLine={false}
                    axisLine={false}
                    interval={0}
                    tickFormatter={formatCategory}
                />
                {tooltip(seriesOrder(series), formatValue, formatCategory, {
                    stroke: 'none',
                    fillOpacity: 0.5,
                })}
                <ChartLegend
                    itemSorter={seriesOrder(series)}
                    content={<ChartLegendContent />}
                />
                {series.map((item) => (
                    <Recharts.Bar
                        radius={[0, 3, 3, 0]}
                        key={item.key}
                        dataKey={item.key}
                        fill={seriesColor(item.color)}
                    />
                ))}
            </Recharts.BarChart>
        </ChartContainer>
    )
}

// A value without a value on either side draws no line, so it needs a dot to show.
function isIsolatedPoint(
    data: ReadonlyArray<Record<string, unknown>>,
    key: string,
    index: number,
): boolean {
    return (
        data[index]?.[key] != null &&
        data[index - 1]?.[key] == null &&
        data[index + 1]?.[key] == null
    )
}

/**
 * One smooth line for each series across the categories, with a tooltip and a legend. A value
 * with no value beside it, such as a single row, shows as a dot. When the x-axis labels do not all fit, Recharts leaves some out.
 */
export function LineChart<Category extends string, Key extends string>({
    label,
    description,
    data,
    categoryKey,
    series,
    formatValue,
    formatCategory,
    className,
}: ChartProps<Category, Key>): React.ReactElement {
    return (
        <ChartContainer
            config={seriesConfig(series)}
            className={cn(CONTAINER_CLASS, className)}
        >
            <Recharts.AreaChart
                data={data}
                title={label}
                desc={description}
                // The top margin keeps the highest y-axis label inside the chart.
                margin={{ top: 12, left: 12, right: 12 }}
            >
                <Recharts.CartesianGrid vertical={false} />
                <Recharts.XAxis
                    tick={AXIS_TICK}
                    interval="preserveStartEnd"
                    minTickGap={24}
                    dataKey={categoryKey}
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    tickFormatter={formatCategory}
                />
                <Recharts.YAxis
                    {...VALUE_AXIS_PROPS}
                    width="auto"
                    tickFormatter={formatValue}
                />
                {tooltip(seriesOrder(series), formatValue, formatCategory)}
                <ChartLegend
                    itemSorter={seriesOrder(series)}
                    content={<ChartLegendContent />}
                />
                {series.map((item) => (
                    <Recharts.Area
                        fill={seriesColor(item.color)}
                        fillOpacity={TREND_FILL_OPACITY}
                        key={item.key}
                        dataKey={item.key}
                        stroke={seriesColor(item.color)}
                        {...TREND_PROPS}
                        dot={makeIsolatedDotRenderer(
                            data,
                            item.key,
                            seriesColor(item.color),
                        )}
                    />
                ))}
            </Recharts.AreaChart>
        </ChartContainer>
    )
}

function makeIsolatedDotRenderer<Row extends Record<string, unknown>>(
    data: readonly Row[],
    key: string,
    color: string,
) {
    return (dot: Recharts.DotItemDotProps) =>
        isIsolatedPoint(data, key, dot.index) ? (
            <Recharts.Dot
                key={dot.index}
                cx={dot.cx}
                cy={dot.cy}
                r={dot.r}
                stroke={color}
                strokeWidth={2}
                fill={color}
            />
        ) : null
}

export interface RangeChartRow<Key extends string> {
    /** Position on the x-axis, for example a time in milliseconds. */
    x: number
    /** Middle value of each series and the band around it; a missing series leaves a gap. */
    values: Partial<
        Record<Key, { value: number; range: readonly [number, number] | null }>
    >
}

export interface RangeChartPoint<Key extends string> {
    x: number
    y: number
    /** The series whose colour the dot takes. */
    series: Key
}

export interface RangeLineChartProps<Key extends string> {
    /** Accessible name of the chart. */
    label: string
    /** Accessible description, for example what the values and the band measure. */
    description?: string
    /** Rows in the order of `x`. */
    data: ReadonlyArray<RangeChartRow<Key>>
    series: ReadonlyArray<ChartSeries<Key>>
    /** Name of the band in the tooltip after the series name, for example `10–90%`. */
    rangeLabel: string
    /** Single values drawn as dots behind the lines, for example each measurement. */
    points?: ReadonlyArray<RangeChartPoint<Key>>
    /** Lines and bands run across rows without a value instead of leaving a gap. */
    connectGaps?: boolean
    /** Lowest and highest x of the axis; by default the first and last row. */
    xDomain?: readonly [number, number]
    /** The x positions that get an axis label; by default Recharts picks round numbers. */
    xTicks?: readonly number[]
    /** Text for a value on the value axis and in the tooltip, for example with its unit. */
    formatValue?: (value: number) => string
    /** Text for an x position on its axis and in the tooltip. */
    formatX?: (x: number) => string
    /** Layout classes only, as for LineChart. */
    className?: string
}

// Area of a dot of `points`, in square pixels.
const POINT_SIZE = 16

/**
 * A line for each series on a numeric x-axis, such as time, with a band around it, for example
 * between two percentiles, and optional single values as dots; with a tooltip and a legend. A
 * value with no value beside it shows as a dot without its band, unless `connectGaps` is set.
 */
export function RangeLineChart<Key extends string>({
    label,
    description,
    data,
    series,
    rangeLabel,
    points,
    connectGaps = false,
    xDomain,
    xTicks,
    formatValue,
    formatX,
    className,
}: RangeLineChartProps<Key>): React.ReactElement {
    const chartSeries = series.map((item) => ({
        ...item,
        valueKey: `value:${item.key}`,
        rangeKey: `range:${item.key}`,
    }))
    const valueSeries = chartSeries.map((item) => ({
        ...item,
        key: item.valueKey,
    }))
    const rows = data.map((row) => ({
        x: row.x,
        ...Object.fromEntries(
            chartSeries.flatMap((item) => [
                [item.valueKey, row.values[item.key]?.value ?? null],
                [item.rangeKey, row.values[item.key]?.range ?? null],
            ]),
        ),
    }))
    const tooltipKeys = chartSeries.flatMap((item) => [
        item.valueKey,
        item.rangeKey,
    ])
    const order = (item: { dataKey?: unknown }) =>
        tooltipKeys.indexOf(String(item.dataKey))
    return (
        <ChartContainer
            config={seriesConfig(valueSeries)}
            className={cn(CONTAINER_CLASS, className)}
        >
            <Recharts.ComposedChart
                data={rows}
                title={label}
                desc={description}
                // The top margin keeps the highest y-axis label inside the chart.
                margin={{ top: 12, left: 12, right: 12 }}
            >
                <Recharts.CartesianGrid vertical={false} />
                <Recharts.XAxis
                    tick={AXIS_TICK}
                    interval="preserveStartEnd"
                    minTickGap={24}
                    dataKey="x"
                    type="number"
                    domain={xDomain ? [...xDomain] : ['dataMin', 'dataMax']}
                    ticks={xTicks ? [...xTicks] : undefined}
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    tickFormatter={formatX}
                />
                <Recharts.YAxis
                    {...VALUE_AXIS_PROPS}
                    width="auto"
                    tickFormatter={formatValue}
                />
                <Recharts.ZAxis range={[POINT_SIZE, POINT_SIZE]} />
                {tooltip(
                    order,
                    formatValue,
                    formatX ? (x) => formatX(Number(x)) : String,
                )}
                <ChartLegend
                    itemSorter={seriesOrder(valueSeries)}
                    content={<ChartLegendContent />}
                />
                {chartSeries.map((item) => (
                    <Recharts.Area
                        key={item.rangeKey}
                        dataKey={item.rangeKey}
                        name={`${item.label} ${rangeLabel}`}
                        legendType="none"
                        stroke="none"
                        fill={seriesColor(item.color)}
                        type={TREND_PROPS.type}
                        fillOpacity={TREND_FILL_OPACITY}
                        connectNulls={connectGaps}
                        activeDot={false}
                    />
                ))}
                {series.map((item) => (
                    <Recharts.Scatter
                        key={`points:${item.key}`}
                        data={points?.filter(
                            (point) => point.series === item.key,
                        )}
                        dataKey="y"
                        legendType="none"
                        tooltipType="none"
                        fill={seriesColor(item.color)}
                        fillOpacity={0.5}
                    />
                ))}
                {chartSeries.map((item) => (
                    <Recharts.Line
                        key={item.valueKey}
                        dataKey={item.valueKey}
                        stroke={seriesColor(item.color)}
                        {...TREND_PROPS}
                        connectNulls={connectGaps}
                        dot={makeRangeDotRenderer(
                            rows,
                            item.valueKey,
                            seriesColor(item.color),
                            connectGaps,
                        )}
                    />
                ))}
            </Recharts.ComposedChart>
        </ChartContainer>
    )
}

function makeRangeDotRenderer(
    rows: readonly Record<string, unknown>[],
    valueKey: string,
    color: string,
    connectGaps: boolean,
) {
    return (dot: Recharts.DotItemDotProps) =>
        (connectGaps
            ? rows.filter((row) => row[valueKey] != null).length === 1
            : isIsolatedPoint(rows, valueKey, dot.index)) &&
        rows[dot.index]?.[valueKey] != null ? (
            <Recharts.Dot
                key={dot.index}
                cx={dot.cx}
                cy={dot.cy}
                r={dot.r}
                stroke={color}
                strokeWidth={2}
                fill={color}
            />
        ) : null
}
