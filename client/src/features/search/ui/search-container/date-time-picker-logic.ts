import { Logic } from '@app/common/features/core/logic/logic'
import {
    addMonthsToSearchFilterDate,
    getCurrentSearchFilterDate,
    getSearchFilterMonthStart,
    setSearchFilterDateDay,
    setSearchFilterDateTimePart,
} from './date-time-picker-utils'

export interface DateTimePickerLogicDependencies {
    initialInputs: { initialValue?: number }
}

export interface DateTimePickerLogicState {
    isOpen: boolean
    draftTimestamp: number | undefined
    viewMonth: Date
    targetElement: HTMLDivElement | null
}

export class DateTimePickerLogic extends Logic<
    DateTimePickerLogicDependencies,
    DateTimePickerLogicState
> {
    constructor(deps: DateTimePickerLogicDependencies) {
        const value = deps.initialInputs.initialValue
        super({
            deps,
            initialState: {
                isOpen: false,
                targetElement: null,
                draftTimestamp: value,
                viewMonth: getSearchFilterMonthStart(
                    value != null
                        ? new Date(value)
                        : getCurrentSearchFilterDate(),
                ),
            },
        })
    }

    setTargetElement = (targetElement: HTMLDivElement | null): void => {
        if (this.state.targetElement !== targetElement) {
            this.setState({ targetElement })
        }
    }

    open = (value?: number): void => {
        const initialDate =
            value != null ? new Date(value) : getCurrentSearchFilterDate()
        this.setState({
            draftTimestamp: value,
            viewMonth: getSearchFilterMonthStart(initialDate),
            isOpen: true,
        })
    }

    openPicker = ({
        disabled,
        pickerMode,
        value,
        input,
    }: {
        disabled: boolean
        pickerMode: 'custom' | 'native'
        value: number | undefined
        input: HTMLInputElement | null
    }): void => {
        if (disabled) {
            return
        }
        if (pickerMode === 'native') {
            if (!input) {
                return
            }
            input.focus()
            if (typeof input.showPicker === 'function') {
                try {
                    input.showPicker()
                    return
                } catch {
                    // Fall back to click when the browser rejects showPicker.
                }
            }
            input.click()
            return
        }
        this.open(value)
    }

    close = (): void => {
        this.setState({ isOpen: false })
    }

    apply = (): number | undefined => {
        const draftTimestamp = this.state.draftTimestamp
        this.close()
        return draftTimestamp
    }

    clear = (): void => {
        this.setState({ draftTimestamp: undefined, isOpen: false })
    }

    selectNow = (): number => {
        const nextTimestamp = getCurrentSearchFilterDate().getTime()
        this.setState({
            draftTimestamp: nextTimestamp,
            viewMonth: getSearchFilterMonthStart(new Date(nextTimestamp)),
            isOpen: false,
        })
        return nextTimestamp
    }

    selectDay = (day: Date): void => {
        this.setState({
            draftTimestamp: setSearchFilterDateDay({
                day,
                sourceTimestamp: this.state.draftTimestamp,
            }),
        })
    }

    setHour = (hours: number): void => {
        this.setState({
            draftTimestamp: setSearchFilterDateTimePart({
                sourceTimestamp: this.state.draftTimestamp,
                hours,
            }),
        })
    }

    setMinutes = (minutes: number): void => {
        this.setState({
            draftTimestamp: setSearchFilterDateTimePart({
                sourceTimestamp: this.state.draftTimestamp,
                minutes,
            }),
        })
    }

    moveMonth = (months: number): void => {
        this.setState({
            viewMonth: addMonthsToSearchFilterDate(
                this.state.viewMonth,
                months,
            ),
        })
    }
}
