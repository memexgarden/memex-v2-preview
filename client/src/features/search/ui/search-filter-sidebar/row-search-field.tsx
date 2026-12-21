import type { KeyboardEvent } from 'react'
import { Button } from '@/features/core/ui/coss/button'
import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
} from '@/features/core/ui/coss/input-group'
import { XIcon } from '@/features/icons'

/** The search field that replaces the label of the My Library and Views rows. */
export const RowSearchField = (props: {
    value: string
    ariaLabel: string
    placeholder: string
    inputRef: (element: HTMLInputElement | null) => void
    onChange: (value: string) => void
    onClear: () => void
    onBlur: () => void
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
    /** The `id` of the row the arrow keys reached. */
    activeDescendantId?: string
}) => {
    // Destructured so the compiler does not type `props` as a ref.
    const { inputRef } = props
    return (
        <div
            role="presentation"
            className="p-1"
            onClick={(event) => event.stopPropagation()}
        >
            <InputGroup>
                <InputGroupInput
                    size="sm"
                    ref={inputRef}
                    aria-label={props.ariaLabel}
                    placeholder={props.placeholder}
                    value={props.value}
                    onChange={(event) => props.onChange(event.target.value)}
                    onBlur={props.onBlur}
                    onKeyDown={props.onKeyDown}
                    aria-activedescendant={props.activeDescendantId}
                    onKeyUp={(event) => event.stopPropagation()}
                />
                {props.value !== '' ? (
                    <InputGroupAddon align="inline-end">
                        <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Clear ${props.ariaLabel.toLowerCase()}`}
                            onClick={props.onClear}
                        >
                            <XIcon />
                        </Button>
                    </InputGroupAddon>
                ) : null}
            </InputGroup>
        </div>
    )
}
