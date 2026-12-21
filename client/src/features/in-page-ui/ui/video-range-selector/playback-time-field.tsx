import {
    InputGroup,
    InputGroupInput,
} from '@/features/core/ui/coss/input-group'
import { Fragment, type ComponentProps } from 'react'
import {
    PLAYBACK_TIME_SEGMENTS,
    type PlaybackTimeParts,
} from './video-range-selector-logic'

type FieldInput = ComponentProps<typeof InputGroupInput>
type FieldGroup = ComponentProps<typeof InputGroup>

interface PlaybackTimeFieldProps {
    value: PlaybackTimeParts
    maxHoursDigits: number
    invalid: boolean
    groupRef: FieldGroup['ref']
    onBlur: FieldGroup['onBlur']
    onKeyDown: FieldGroup['onKeyDown']
    onPaste: FieldGroup['onPaste']
    onSelectSegment: FieldInput['onFocus'] & FieldInput['onClick']
    onChange: FieldInput['onChange']
}

export function PlaybackTimeField({
    value,
    maxHoursDigits,
    invalid,
    groupRef,
    onBlur,
    onKeyDown,
    onPaste,
    onSelectSegment,
    onChange,
}: PlaybackTimeFieldProps) {
    return (
        <InputGroup
            ref={groupRef}
            className="w-fit tabular-nums"
            aria-label="Playback time (hours, minutes, seconds)"
            onBlur={onBlur}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
        >
            {PLAYBACK_TIME_SEGMENTS.map((segment, index) => (
                <Fragment key={segment}>
                    {index > 0 && (
                        <span className="-mx-1" aria-hidden="true">
                            :
                        </span>
                    )}
                    <InputGroupInput
                        className={
                            segment === 'hours' && maxHoursDigits > 2
                                ? '*:w-14'
                                : '*:w-10'
                        }
                        nativeInput
                        size="sm"
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={segment === 'hours' ? maxHoursDigits : 2}
                        name={segment}
                        aria-label={segment}
                        aria-invalid={invalid || undefined}
                        value={value[segment]}
                        onFocus={onSelectSegment}
                        onClick={onSelectSegment}
                        onChange={onChange}
                    />
                </Fragment>
            ))}
        </InputGroup>
    )
}
