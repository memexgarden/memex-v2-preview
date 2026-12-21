import { useOverlay } from '@/features/core/ui/components/overlay'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { Button } from '@/features/core/ui/coss/button'
import { Label } from '@/features/core/ui/coss/label'
import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
} from '@/features/core/ui/coss/input-group'
import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { useLogic } from '@/features/core/logic/use-logic'

import {
    SearchDateFieldLogic,
    searchTimestampToInputValue,
    type SearchDateBoundary,
} from './search-date-field-logic'
import { CalendarIcon } from '@/features/icons'

const Calendar = lazySurface(
    async () => (await import('../search-filter-sidebar/calendar')).Calendar,
)

export interface SearchDateFieldProps {
    label: string
    value?: number
    boundary: SearchDateBoundary
    onChange: (value?: number) => void
    disabled?: boolean
    forceDateOnly?: boolean
}
// The calendar button of the group replaces the native calendar icon.
const NATIVE_CALENDAR_ICON_CLASS_NAME =
    '*:[input]:[&::-webkit-calendar-picker-indicator]:hidden *:[input]:[&::-webkit-calendar-picker-indicator]:appearance-none'
export const SearchDateField = (props: SearchDateFieldProps) => {
    const { logic, state } = useLogic({
        LogicClass: SearchDateFieldLogic,
        deps: {},
        inputs: {
            value: props.value,
            boundary: props.boundary,
            forceDateOnly: props.forceDateOnly,
            onChange: props.onChange,
        },
    })
    const { setAnchorElement } = logic
    const anchorElement = state.anchorElement
    const inputValue = searchTimestampToInputValue(props.value, state.showTime)
    const calendarValue =
        props.value != null ? new Date(props.value) : undefined

    const searchOverlay1 = useOverlay({
        kind: 'popover',
        isOpen: !!(state.isCalendarOpen && anchorElement != null),
        onClose: logic.closeCalendar,
        targetRef: anchorElement,
        placement: 'bottom-start',
        offset: 8,
        portalContainer: undefined,
    })
    return (
        <div className={cn('flex', 'flex-col', 'gap-1.5', undefined)}>
            <div
                className={cn(
                    'flex',
                    'items-center',
                    'justify-between',
                    'w-full',
                    'min-w-0',
                    undefined,
                )}
            >
                <Label>{props.label}</Label>
                <div
                    className={cn(
                        'flex',
                        'flex-none',
                        'items-center',
                        'gap-2',
                        'ml-2',
                        undefined,
                    )}
                >
                    {props.value != null ? (
                        <Button
                            variant={'ghost'}
                            size={'xs'}
                            type={'button'}
                            disabled={props.disabled}
                            onClick={logic.clear}
                        >
                            {<>Clear</>}
                        </Button>
                    ) : null}
                    {!props.forceDateOnly ? (
                        <Button
                            variant={'ghost'}
                            size={'xs'}
                            type={'button'}
                            disabled={props.disabled}
                            onClick={logic.toggleTime}
                        >
                            {<>{state.showTime ? 'Remove time' : 'Add time'}</>}
                        </Button>
                    ) : null}
                </div>
            </div>
            <div
                ref={setAnchorElement}
                className={cn('relative', 'w-full', undefined)}
            >
                <InputGroup>
                    <InputGroupAddon>
                        <Button
                            variant={'ghost'}
                            size={'icon-xs'}
                            type={'button'}
                            aria-label={`Open ${props.label} calendar`}
                            aria-expanded={state.isCalendarOpen}
                            disabled={props.disabled}
                            onClick={logic.toggleCalendar}
                        >
                            <CalendarIcon className="shrink-0" />
                        </Button>
                    </InputGroupAddon>
                    <InputGroupInput
                        className={NATIVE_CALENDAR_ICON_CLASS_NAME}
                        aria-label={props.label}
                        disabled={props.disabled}
                        onChange={logic.setInputValue}
                        type={state.showTime ? 'datetime-local' : 'date'}
                        value={inputValue}
                    />
                </InputGroup>
            </div>
            {state.isCalendarOpen && anchorElement != null ? (
                <Popover {...searchOverlay1.rootProps} modal={false}>
                    <PopoverPopup
                        {...searchOverlay1.popupProps}
                        {...searchOverlay1.focusProps}
                        portalProps={searchOverlay1.portalProps}
                        anchor={anchorElement}
                        {...searchOverlay1.positionProps}
                    >
                        <div className={cn('flex', 'flex-col', 'gap-2')}>
                            <Calendar
                                mode="single"
                                selected={calendarValue}
                                defaultMonth={calendarValue}
                                onSelect={logic.selectCalendarDate}
                            />
                            <div
                                className={cn(
                                    'flex',
                                    'items-center',
                                    'gap-1',
                                    'pt-1',
                                    undefined,
                                )}
                            >
                                <Button
                                    variant={'ghost'}
                                    size={'sm'}
                                    onClick={() =>
                                        logic.selectCalendarDate(new Date())
                                    }
                                >
                                    {'Today'}
                                </Button>
                                <Button
                                    variant={'ghost'}
                                    size={'sm'}
                                    onClick={logic.clear}
                                >
                                    {'Clear'}
                                </Button>
                            </div>
                        </div>
                    </PopoverPopup>
                </Popover>
            ) : null}
        </div>
    )
}
