import type { IconSource } from '@/features/icons/types'
import { SourceIcon } from '@/features/icons/source-icon'
import {
    InputGroup,
    InputGroupAddon,
} from '@/features/core/ui/coss/input-group'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Input } from '@/features/core/ui/coss/input'
import { Alert } from '@/features/core/ui/coss/alert'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { Button } from '@/features/core/ui/coss/button'

import { useLogic } from '@/features/core/logic/use-logic'
import {
    MemexHandleFieldLogic,
    type MemexHandleValidationResult,
} from './memex-handle-field-logic'

export type { MemexHandleValidationResult } from './memex-handle-field-logic'
export {
    getMemexHandleProfileEditError,
    getMemexHandleProfileEditIssue,
    type MemexHandleProfileEditIssue,
} from './memex-handle-field-logic'

export interface MemexHandleFieldProps {
    id?: string
    value: string
    placeholder?: string
    ariaLabel?: string
    icon?: IconSource
    required?: boolean
    isLifetimePlan: boolean
    currentUserId?: string | null
    currentMemexHandle?: string | null
    availabilityCheckDelayMs?: number
    checkAvailability?: (params: {
        handle: string
        currentUserId?: string | null
    }) => Promise<boolean>
    onChange: (value: string) => void
    onValidationChange?: (result: MemexHandleValidationResult) => void
    onLifetimeHandleUpgrade?: () => void
}

export function MemexHandleField(props: MemexHandleFieldProps) {
    const { logic, state } = useLogic({
        LogicClass: MemexHandleFieldLogic,
        deps: {},
        inputs: props,
    })
    const showLifetimeHandleUpgrade =
        state.issue?.kind === 'requiresLifetime' &&
        props.onLifetimeHandleUpgrade != null
    const message = showLifetimeHandleUpgrade
        ? state.availabilityMessage
        : (state.issue?.message ?? state.availabilityMessage)
    const isError =
        state.issue?.kind === 'blocked' || state.availabilityState === 'error'
    const status = isError ? 'error' : undefined

    return (
        <>
            <InputGroup>
                {props.icon ? (
                    <InputGroupAddon>
                        <SourceIcon icon={props.icon} size="16px" />
                    </InputGroupAddon>
                ) : null}
                <Input
                    aria-label={props.ariaLabel ?? 'Memex handle'}
                    onChange={(event) => {
                        event.stopPropagation()
                        ;((event) => logic.setHandle(event.target.value))(event)
                    }}
                    aria-invalid={status === 'error'}
                    id={props.id}
                    required={props.required}
                    value={props.value}
                    placeholder={props.placeholder ?? 'Memex Handle'}
                    onKeyDown={(event) => {
                        event.stopPropagation()
                        event.nativeEvent.stopImmediatePropagation()
                    }}
                    onKeyUp={(event) => {
                        event.stopPropagation()
                        event.nativeEvent.stopImmediatePropagation()
                    }}
                    onKeyPress={(event) => {
                        event.stopPropagation()
                        event.nativeEvent.stopImmediatePropagation()
                    }}
                    onClick={(event) => {
                        event.stopPropagation()
                    }}
                    data-memex-text-field="true"
                    data-memex-text-field-input="true"
                />
            </InputGroup>
            {message ? (
                <Alert
                    variant={isError ? 'error' : 'info'}
                    role={isError ? 'alert' : 'status'}
                    className={'flex items-center'}
                >
                    {state.availabilityState === 'running' ? (
                        <Spinner role="status" aria-label="Loading" />
                    ) : null}
                    <span>{message}</span>
                </Alert>
            ) : null}
            {showLifetimeHandleUpgrade ? (
                <div className={'overflow-hidden'}>
                    <div className={'items-center justify-between'}>
                        <span>{state.issue?.message}</span>
                        <Button
                            variant="default"
                            size="xs"
                            onClick={props.onLifetimeHandleUpgrade}
                            className={'flex-none'}
                        >
                            {'Upgrade'}
                        </Button>
                    </div>
                </div>
            ) : null}
        </>
    )
}
