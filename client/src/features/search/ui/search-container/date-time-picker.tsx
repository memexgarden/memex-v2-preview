import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import {
    Select,
    SelectTrigger,
    SelectValue,
    SelectPopup,
    SelectItem,
} from '@/features/core/ui/components/responsive-select'
import { SearchSelectOverlayLogic } from './search-select-overlay-logic'
import { Button } from '@/features/core/ui/coss/button'
import {
    InputGroup,
    InputGroupInput,
    InputGroupAddon,
} from '@/features/core/ui/coss/input-group'
import { cn } from '@/features/core/ui/coss/lib/utils'

import { useRef } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { DateTimePickerLogic } from './date-time-picker-logic'
import {
    areSearchFilterDatesOnSameDay,
    buildSearchFilterCalendarGrid,
    formatSearchFilterDateValue,
    formatSearchFilterDateTimeValue,
    getCurrentSearchFilterDate,
    getSearchFilterHourOptions,
    getSearchFilterTimeOptions,
    padDateTimeSegment,
    parseSearchFilterDateValue,
    parseSearchFilterDateTimeValue,
} from './date-time-picker-utils'
import {
    CalendarIcon,
    ChevronLeftIcon,
    ChevronRightIcon,
} from '@/features/icons'

export {
    areSearchFilterDatesOnSameDay,
    buildSearchFilterCalendarGrid,
    formatSearchFilterDateValue,
    formatSearchFilterDateTimeValue,
    getCurrentSearchFilterDate,
    parseSearchFilterDateValue,
    parseSearchFilterDateTimeValue,
    padDateTimeSegment,
} from './date-time-picker-utils'
const selectOverlayDeps = {}

const DATE_PICKER_WEEKDAY_LABELS = [
    'Sun',
    'Mon',
    'Tue',
    'Wed',
    'Thu',
    'Fri',
    'Sat',
]
export interface SearchFilterDateTimeFieldProps {
    label: string
    placeholder: string
    value?: number
    onChange: (value?: number) => void
    pickerMode?: 'custom' | 'native'
    disabled?: boolean
}
export const SearchFilterDateTimeField = ({
    label,
    placeholder,
    value,
    onChange,
    pickerMode = 'custom',
    disabled = false,
}: SearchFilterDateTimeFieldProps) => {
    const inputRef = useRef<HTMLInputElement>(null)
    const { logic, state } = useLogic({
        LogicClass: DateTimePickerLogic,
        deps: {},
        initialInputs: { initialValue: value },
    })
    const { isOpen, draftTimestamp, viewMonth, targetElement } = state
    const { setTargetElement } = logic
    const draftDate =
        draftTimestamp != null
            ? new Date(draftTimestamp)
            : getCurrentSearchFilterDate()
    const selectedDate =
        draftTimestamp != null ? new Date(draftTimestamp) : undefined
    const calendarDays = (() => buildSearchFilterCalendarGrid(viewMonth))()
    const hourOptions = (() => getSearchFilterHourOptions())()
    const minuteOptions = (() => getSearchFilterTimeOptions())()
    const closePicker = () => {
        logic.close()
    }
    const applyDraft = () => {
        onChange(logic.apply())
    }
    const clearValue = () => {
        onChange(undefined)
        logic.clear()
    }
    const selectNow = () => {
        onChange(logic.selectNow())
    }
    const parseInputValue =
        pickerMode === 'native'
            ? parseSearchFilterDateValue
            : parseSearchFilterDateTimeValue

    const searchOverlay1 = useOverlay({
        kind: 'popover',
        isOpen: !!(pickerMode === 'custom' && isOpen),
        onClose: closePicker,
        targetRef: targetElement,
        placement: 'bottom-start',
        offset: 8,
        portalContainer: undefined,
    })

    const searchOverlay2Logic = useLogic({
        LogicClass: SearchSelectOverlayLogic,
        deps: selectOverlayDeps,
    })
    const searchOverlay2 = useResponsiveOverlay({
        kind: 'select',
        isOpen: searchOverlay2Logic.state.isOpen,
        onClose: searchOverlay2Logic.logic.close,
    })

    const searchOverlay3Logic = useLogic({
        LogicClass: SearchSelectOverlayLogic,
        deps: selectOverlayDeps,
    })
    const searchOverlay3 = useResponsiveOverlay({
        kind: 'select',
        isOpen: searchOverlay3Logic.state.isOpen,
        onClose: searchOverlay3Logic.logic.close,
    })
    return (
        <div className={cn('flex', 'flex-col', 'gap-1.5', undefined)}>
            <span>{label}</span>
            <div
                ref={setTargetElement}
                className={cn('w-full', 'relative', undefined)}
            >
                <InputGroup>
                    <InputGroupInput
                        placeholder={placeholder}
                        type={
                            pickerMode === 'native' ? 'date' : 'datetime-local'
                        }
                        value={
                            pickerMode === 'native'
                                ? formatSearchFilterDateValue(value)
                                : formatSearchFilterDateTimeValue(value)
                        }
                        onChange={(event) =>
                            ((nextValue: string) =>
                                onChange(parseInputValue(nextValue)))(
                                event.target.value,
                            )
                        }
                        onKeyDown={(event) => {
                            event.stopPropagation()
                            if (
                                !event.nativeEvent.isComposing &&
                                !event.defaultPrevented &&
                                event.key === 'Enter'
                            )
                                onChange(
                                    parseInputValue(event.currentTarget.value),
                                )
                        }}
                        disabled={disabled}
                        size="sm"
                        ref={inputRef}
                        aria-label={label}
                    />
                    <InputGroupAddon align="inline-end">
                        <Button
                            variant={'secondary'}
                            size={'icon-xs'}
                            type={'button'}
                            aria-label={`Open ${label} date and time picker`}
                            disabled={disabled}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={(event) => {
                                event.preventDefault()
                                event.stopPropagation()
                                logic.openPicker({
                                    disabled,
                                    pickerMode,
                                    value,
                                    input: inputRef.current,
                                })
                            }}
                        >
                            {
                                <>
                                    <CalendarIcon
                                        size="16px"
                                        className="shrink-0"
                                    />
                                </>
                            }
                        </Button>
                    </InputGroupAddon>
                </InputGroup>
            </div>
            {pickerMode === 'custom' && isOpen && (
                <Popover {...searchOverlay1.rootProps} modal={false}>
                    <PopoverPopup
                        {...searchOverlay1.popupProps}
                        {...searchOverlay1.focusProps}
                        portalProps={searchOverlay1.portalProps}
                        anchor={targetElement}
                        {...searchOverlay1.positionProps}
                        className="w-75"
                    >
                        <div
                            className={cn(
                                'flex',
                                'flex-col',
                                'gap-3',
                                'p-3',
                                undefined,
                            )}
                        >
                            <div
                                className={cn(
                                    'flex',
                                    'items-center',
                                    'justify-between',
                                    'gap-2',
                                    undefined,
                                )}
                            >
                                <Button
                                    variant={'ghost'}
                                    size={'icon-sm'}
                                    onClick={() => logic.moveMonth(-1)}
                                    aria-label={'Previous month'}
                                >
                                    <ChevronLeftIcon className="shrink-0" />
                                </Button>
                                <span>
                                    {viewMonth.toLocaleString(undefined, {
                                        month: 'long',
                                        year: 'numeric',
                                    })}
                                </span>
                                <Button
                                    variant={'ghost'}
                                    size={'icon-sm'}
                                    onClick={() => logic.moveMonth(1)}
                                    aria-label={'Next month'}
                                >
                                    <ChevronRightIcon className="shrink-0" />
                                </Button>
                            </div>

                            <div
                                className={cn(
                                    'grid',
                                    'grid-cols-7',
                                    'gap-1',
                                    undefined,
                                )}
                            >
                                {DATE_PICKER_WEEKDAY_LABELS.map(
                                    (weekdayLabel) => (
                                        <span
                                            key={weekdayLabel}
                                            className={cn(
                                                'text-center',
                                                undefined,
                                            )}
                                        >
                                            {weekdayLabel}
                                        </span>
                                    ),
                                )}
                            </div>

                            <div className="grid grid-cols-7 justify-items-center gap-1">
                                {calendarDays.map((day) => {
                                    const isSelected =
                                        selectedDate != null &&
                                        areSearchFilterDatesOnSameDay(
                                            day,
                                            selectedDate,
                                        )

                                    return (
                                        <Button
                                            variant={
                                                isSelected ? 'default' : 'ghost'
                                            }
                                            size={'icon-sm'}
                                            key={day.toISOString()}
                                            type={'button'}
                                            onClick={() => logic.selectDay(day)}
                                            aria-pressed={isSelected}
                                            aria-label={day.toLocaleDateString(
                                                undefined,
                                                {
                                                    dateStyle: 'full',
                                                },
                                            )}
                                        >
                                            {<>{day.getDate()}</>}
                                        </Button>
                                    )
                                })}
                            </div>

                            <div
                                className={cn(
                                    'grid',
                                    'grid-cols-2',
                                    'gap-2.5',
                                    undefined,
                                )}
                            >
                                <div
                                    className={cn(
                                        'flex',
                                        'flex-col',
                                        'gap-1.5',
                                        undefined,
                                    )}
                                >
                                    <span>Hour</span>
                                    <Select
                                        {...searchOverlay2.rootProps}
                                        {...searchOverlay2.modalProps}
                                        onOpenChange={(open, details) => {
                                            searchOverlay2.rootProps.onOpenChange(
                                                open,
                                                details,
                                            )
                                            if (open)
                                                searchOverlay2Logic.logic.open()
                                        }}
                                        value={padDateTimeSegment(
                                            draftDate.getHours(),
                                        )}
                                        onValueChange={(value) => {
                                            if (value != null)
                                                ((value) =>
                                                    logic.setHour(
                                                        Number(value),
                                                    ))(value)
                                        }}
                                        disabled={false}
                                    >
                                        <SelectTrigger
                                            aria-label={`${label} hour`}
                                            size="sm"
                                            className="min-w-0"
                                        >
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectPopup
                                            {...searchOverlay2.positionProps}
                                            portalProps={
                                                searchOverlay2.portalProps
                                            }
                                            {...searchOverlay2.popupProps}
                                            {...searchOverlay2.focusProps}
                                            alignItemWithTrigger={false}
                                            aria-label={`${label} hour`}
                                        >
                                            {hourOptions
                                                .map((value) => ({
                                                    value,
                                                    label: value,
                                                }))
                                                .map((option) => (
                                                    <SelectItem
                                                        key={option.value}
                                                        value={option.value}
                                                    >
                                                        {option.label}
                                                    </SelectItem>
                                                ))}
                                        </SelectPopup>
                                    </Select>
                                </div>
                                <div
                                    className={cn(
                                        'flex',
                                        'flex-col',
                                        'gap-1.5',
                                        undefined,
                                    )}
                                >
                                    <span>Minute</span>
                                    <Select
                                        {...searchOverlay3.rootProps}
                                        {...searchOverlay3.modalProps}
                                        onOpenChange={(open, details) => {
                                            searchOverlay3.rootProps.onOpenChange(
                                                open,
                                                details,
                                            )
                                            if (open)
                                                searchOverlay3Logic.logic.open()
                                        }}
                                        value={padDateTimeSegment(
                                            draftDate.getMinutes(),
                                        )}
                                        onValueChange={(value) => {
                                            if (value != null)
                                                ((value) =>
                                                    logic.setMinutes(
                                                        Number(value),
                                                    ))(value)
                                        }}
                                        disabled={false}
                                    >
                                        <SelectTrigger
                                            aria-label={`${label} minute`}
                                            size="sm"
                                            className="min-w-0"
                                        >
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectPopup
                                            {...searchOverlay3.positionProps}
                                            portalProps={
                                                searchOverlay3.portalProps
                                            }
                                            {...searchOverlay3.popupProps}
                                            {...searchOverlay3.focusProps}
                                            alignItemWithTrigger={false}
                                            aria-label={`${label} minute`}
                                        >
                                            {minuteOptions
                                                .map((value) => ({
                                                    value,
                                                    label: value,
                                                }))
                                                .map((option) => (
                                                    <SelectItem
                                                        key={option.value}
                                                        value={option.value}
                                                    >
                                                        {option.label}
                                                    </SelectItem>
                                                ))}
                                        </SelectPopup>
                                    </Select>
                                </div>
                            </div>

                            <div
                                className={cn(
                                    'flex',
                                    'items-center',
                                    'gap-2',
                                    undefined,
                                )}
                            >
                                <Button
                                    variant={'ghost'}
                                    size={'sm'}
                                    onClick={selectNow}
                                >
                                    {'Now'}
                                </Button>
                                <Button
                                    variant={'ghost'}
                                    size={'sm'}
                                    onClick={clearValue}
                                >
                                    {'Clear'}
                                </Button>
                                <div className={cn('flex-1', undefined)} />
                                <Button
                                    variant={'default'}
                                    size={'sm'}
                                    onClick={applyDraft}
                                >
                                    {'Done'}
                                </Button>
                            </div>
                        </div>
                    </PopoverPopup>
                </Popover>
            )}
        </div>
    )
}
