import {
    CalendarDate,
    CalendarDateTime,
    parseDate,
    parseDateTime,
} from '@internationalized/date'
import { Logic } from '@app/common/features/core/logic/logic'
import type { DateValue } from 'react-aria-components'

export type SearchDateBoundary = 'start' | 'end'

export interface SearchDateFieldLogicDependencies {
    value?: number
    boundary: SearchDateBoundary
    forceDateOnly?: boolean
    onChange: (value?: number) => void
}

export interface SearchDateFieldLogicState {
    isCalendarOpen: boolean
    showTime: boolean
    anchorElement: HTMLDivElement | null
}

function isBoundaryTime(
    timestamp: number,
    boundary: SearchDateBoundary,
): boolean {
    const date = new Date(timestamp)
    if (boundary === 'start') {
        return (
            date.getHours() === 0 &&
            date.getMinutes() === 0 &&
            date.getSeconds() === 0 &&
            date.getMilliseconds() === 0
        )
    }

    return (
        date.getHours() === 23 &&
        date.getMinutes() === 59 &&
        date.getSeconds() === 59 &&
        date.getMilliseconds() === 999
    )
}

export function searchTimestampToDateValue(
    timestamp: number | undefined,
    showTime: boolean,
): CalendarDate | CalendarDateTime | null {
    if (timestamp == null || Number.isNaN(timestamp)) {
        return null
    }

    const date = new Date(timestamp)
    if (Number.isNaN(date.getTime())) {
        return null
    }

    if (!showTime) {
        return new CalendarDate(
            date.getFullYear(),
            date.getMonth() + 1,
            date.getDate(),
        )
    }

    return new CalendarDateTime(
        date.getFullYear(),
        date.getMonth() + 1,
        date.getDate(),
        date.getHours(),
        date.getMinutes(),
    )
}

export function searchTimestampToInputValue(
    timestamp: number | undefined,
    showTime: boolean,
): string {
    return searchTimestampToDateValue(timestamp, showTime)?.toString() ?? ''
}

export function searchDateValueToTimestamp(
    value: DateValue,
    boundary: SearchDateBoundary,
    showTime: boolean,
): number {
    if (showTime && 'hour' in value) {
        return new Date(
            value.year,
            value.month - 1,
            value.day,
            value.hour,
            value.minute,
            0,
            0,
        ).getTime()
    }

    if (boundary === 'end') {
        return new Date(
            value.year,
            value.month - 1,
            value.day,
            23,
            59,
            59,
            999,
        ).getTime()
    }

    return new Date(value.year, value.month - 1, value.day).getTime()
}

export class SearchDateFieldLogic extends Logic<
    { initialInputs: SearchDateFieldLogicDependencies },
    SearchDateFieldLogicState
> {
    constructor(deps: { initialInputs: SearchDateFieldLogicDependencies }) {
        super({
            deps,
            initialState: {
                isCalendarOpen: false,
                anchorElement: null,
                showTime:
                    !deps.initialInputs.forceDateOnly &&
                    deps.initialInputs.value != null &&
                    !isBoundaryTime(
                        deps.initialInputs.value,
                        deps.initialInputs.boundary,
                    ),
            },
        })
    }

    protected onInputsChange(): void {
        if (this.currentInputs.forceDateOnly && this.state.showTime) {
            this.setState({ showTime: false })
        }
    }

    private changeValue(value: number | undefined): void {
        this.currentInputs.onChange(value)
    }

    setAnchorElement = (anchorElement: HTMLDivElement | null): void => {
        if (this.state.anchorElement !== anchorElement) {
            this.setState({ anchorElement })
        }
    }

    toggleCalendar = (): void => {
        this.setState({ isCalendarOpen: !this.state.isCalendarOpen })
    }

    closeCalendar = (): void => {
        this.setState({ isCalendarOpen: false })
    }

    setValue = (value: DateValue | null): void => {
        this.changeValue(
            value == null
                ? undefined
                : searchDateValueToTimestamp(
                      value,
                      this.currentInputs.boundary,
                      this.state.showTime,
                  ),
        )
    }

    setInputValue = (event: { target: { value: string } }): void => {
        const raw = event.target.value
        if (raw === '') {
            this.changeValue(undefined)
            return
        }
        // Native inputs allow years above 9999, which the filter cannot hold.
        if (!/^\d{4}-\d{2}-\d{2}/.test(raw)) {
            return
        }
        this.setValue(this.state.showTime ? parseDateTime(raw) : parseDate(raw))
    }

    selectCalendarDate = (value: Date | undefined): void => {
        if (value == null) {
            return
        }
        const selectedDate = new CalendarDate(
            value.getFullYear(),
            value.getMonth() + 1,
            value.getDate(),
        )
        const currentValue = searchTimestampToDateValue(
            this.currentInputs.value,
            this.state.showTime,
        )
        const nextValue =
            this.state.showTime &&
            currentValue != null &&
            'hour' in currentValue
                ? new CalendarDateTime(
                      selectedDate.year,
                      selectedDate.month,
                      selectedDate.day,
                      currentValue.hour,
                      currentValue.minute,
                  )
                : selectedDate

        this.setValue(nextValue)
        this.closeCalendar()
    }

    clear = (): void => {
        this.changeValue(undefined)
        this.closeCalendar()
    }

    toggleTime = (): void => {
        if (this.state.showTime) {
            const dateValue = searchTimestampToDateValue(
                this.currentInputs.value,
                false,
            )
            this.setState({ showTime: false })
            if (dateValue != null) {
                this.changeValue(
                    searchDateValueToTimestamp(
                        dateValue,
                        this.currentInputs.boundary,
                        false,
                    ),
                )
            }
            return
        }

        this.setState({ showTime: true })
    }
}
