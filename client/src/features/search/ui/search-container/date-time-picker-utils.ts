export const padDateTimeSegment = (value: number): string =>
    `${value}`.padStart(2, '0')

export const formatSearchFilterDateTimeValue = (timestamp?: number): string => {
    if (timestamp == null || Number.isNaN(timestamp)) {
        return ''
    }

    const date = new Date(timestamp)
    if (Number.isNaN(date.getTime())) {
        return ''
    }

    return `${String(date.getFullYear()).padStart(4, '0')}-${padDateTimeSegment(
        date.getMonth() + 1,
    )}-${padDateTimeSegment(date.getDate())}T${padDateTimeSegment(
        date.getHours(),
    )}:${padDateTimeSegment(date.getMinutes())}`
}

export const formatSearchFilterDateValue = (timestamp?: number): string => {
    if (timestamp == null || Number.isNaN(timestamp)) {
        return ''
    }

    const date = new Date(timestamp)
    if (Number.isNaN(date.getTime())) {
        return ''
    }

    return `${String(date.getFullYear()).padStart(4, '0')}-${padDateTimeSegment(
        date.getMonth() + 1,
    )}-${padDateTimeSegment(date.getDate())}`
}

export const parseSearchFilterDateTimeValue = (
    value: string,
): number | undefined => {
    if (!value.trim()) {
        return undefined
    }

    const timestamp = new Date(value).getTime()
    if (Number.isNaN(timestamp)) {
        return undefined
    }

    return timestamp
}

export const parseSearchFilterDateValue = (
    value: string,
): number | undefined => {
    if (!value.trim()) {
        return undefined
    }

    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    if (match == null) {
        return undefined
    }

    const [, year, month, day] = match
    const date = new Date(0)
    date.setHours(0, 0, 0, 0)
    date.setFullYear(Number(year), Number(month) - 1, Number(day))
    if (
        date.getFullYear() !== Number(year) ||
        date.getMonth() !== Number(month) - 1 ||
        date.getDate() !== Number(day)
    ) {
        return undefined
    }

    return date.getTime()
}

export const getCurrentSearchFilterDate = (): Date => {
    const now = new Date()
    now.setSeconds(0, 0)
    return now
}

export const getSearchFilterMonthStart = (date: Date): Date => {
    const monthStart = new Date(date)
    monthStart.setDate(1)
    monthStart.setHours(0, 0, 0, 0)
    return monthStart
}

export const addMonthsToSearchFilterDate = (
    date: Date,
    months: number,
): Date => {
    const monthStart = getSearchFilterMonthStart(date)
    monthStart.setMonth(monthStart.getMonth() + months)
    monthStart.setHours(0, 0, 0, 0)
    return monthStart
}

export const areSearchFilterDatesOnSameDay = (a: Date, b: Date): boolean =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()

export const buildSearchFilterCalendarGrid = (month: Date): Date[] => {
    const monthStart = getSearchFilterMonthStart(month)
    const gridStart = new Date(monthStart)
    gridStart.setDate(1 - monthStart.getDay())
    gridStart.setHours(0, 0, 0, 0)

    return Array.from({ length: 42 }, (_, index) => {
        const day = new Date(gridStart)
        day.setDate(gridStart.getDate() + index)
        return day
    })
}

export const getSearchFilterTimeOptions = (): string[] =>
    Array.from({ length: 60 }, (_, index) => padDateTimeSegment(index))

export const getSearchFilterHourOptions = (): string[] =>
    Array.from({ length: 24 }, (_, index) => padDateTimeSegment(index))

export const setSearchFilterDateDay = (params: {
    day: Date
    sourceTimestamp?: number
}): number => {
    const sourceDate =
        params.sourceTimestamp != null
            ? new Date(params.sourceTimestamp)
            : getCurrentSearchFilterDate()

    const result = new Date(params.day)
    return result.setHours(sourceDate.getHours(), sourceDate.getMinutes(), 0, 0)
}

export const setSearchFilterDateTimePart = (params: {
    sourceTimestamp?: number
    hours?: number
    minutes?: number
}): number => {
    const sourceDate =
        params.sourceTimestamp != null
            ? new Date(params.sourceTimestamp)
            : getCurrentSearchFilterDate()

    const hours = params.hours ?? sourceDate.getHours()
    const minutes = params.minutes ?? sourceDate.getMinutes()

    return sourceDate.setHours(hours, minutes, 0, 0)
}
