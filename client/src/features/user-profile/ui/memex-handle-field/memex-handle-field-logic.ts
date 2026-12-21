import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import {
    getMemexHandleProfileEditIssue,
    type MemexHandleProfileEditIssue,
    type MemexHandleValidationResult,
} from '@/utils/memex-handle-profile-edit'

export {
    getMemexHandleProfileEditError,
    getMemexHandleProfileEditIssue,
    type MemexHandleProfileEditIssue,
    type MemexHandleValidationResult,
} from '@/utils/memex-handle-profile-edit'

export interface MemexHandleFieldLogicState {
    issue: MemexHandleProfileEditIssue | null
    availabilityState: TaskState
    availabilityMessage: string | null
}

export interface MemexHandleFieldLogicDependencies {
    value: string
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
}

const DEFAULT_AVAILABILITY_CHECK_DELAY_MS = 250

function isSameHandle(
    handle: string,
    currentMemexHandle?: string | null,
): boolean {
    return (
        handle.trim().toLowerCase() ===
        (currentMemexHandle?.trim().toLowerCase() ?? '')
    )
}

export class MemexHandleFieldLogic extends Logic<
    Record<never, never> & {
        initialInputs: MemexHandleFieldLogicDependencies
    },
    MemexHandleFieldLogicState
> {
    private validationRequestId = 0
    private availabilityTimer: ReturnType<typeof setTimeout> | null = null
    private isReady = false

    constructor(
        deps: Record<never, never> & {
            initialInputs: MemexHandleFieldLogicDependencies
        },
    ) {
        super({
            deps,
            initialState: {
                issue: null,
                availabilityState: 'pristine',
                availabilityMessage: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.isReady = true
        this.validateHandle(this.currentInputs.value)
    }

    protected onInputsChange(
        previous: MemexHandleFieldLogicDependencies,
    ): void {
        if (!this.isReady) return
        const newDeps = this.currentInputs
        const shouldValidate =
            previous.value !== newDeps.value ||
            previous.required !== newDeps.required ||
            previous.isLifetimePlan !== newDeps.isLifetimePlan ||
            previous.currentUserId !== newDeps.currentUserId ||
            previous.currentMemexHandle !== newDeps.currentMemexHandle ||
            previous.availabilityCheckDelayMs !==
                newDeps.availabilityCheckDelayMs

        if (shouldValidate) {
            this.validateHandle(newDeps.value)
        }
    }

    protected async onCleanup(): Promise<void> {
        this.clearAvailabilityTimer()
    }

    setHandle = (value: string) => {
        this.currentInputs.onChange(value)
        this.validateHandle(value)
    }

    private clearAvailabilityTimer() {
        if (this.availabilityTimer == null) {
            return
        }

        clearTimeout(this.availabilityTimer)
        this.availabilityTimer = null
    }

    private emitValidation(result: MemexHandleValidationResult) {
        this.currentInputs.onValidationChange?.(result)
    }

    private validateHandle(value: string) {
        const handle = value.trim()
        const issue = getMemexHandleProfileEditIssue({
            handle,
            required: this.currentInputs.required,
            isLifetimePlan: this.currentInputs.isLifetimePlan,
        })
        const requestId = ++this.validationRequestId
        this.clearAvailabilityTimer()

        if (!handle) {
            this.setState({
                issue: null,
                availabilityState: 'pristine',
                availabilityMessage: null,
            })
            this.emitValidation({
                isValid: this.currentInputs.required !== true,
                message: null,
                issueKind:
                    this.currentInputs.required === true ? 'blocked' : null,
                availabilityState: 'pristine',
            })
            return
        }

        if (issue) {
            this.setState({
                issue,
                availabilityState: 'pristine',
                availabilityMessage: null,
            })
            this.emitValidation({
                isValid: false,
                message: issue.message,
                issueKind: issue.kind,
                availabilityState: 'pristine',
            })
            return
        }

        if (isSameHandle(handle, this.currentInputs.currentMemexHandle)) {
            this.setState({
                issue: null,
                availabilityState: 'success',
                availabilityMessage: null,
            })
            this.emitValidation({
                isValid: true,
                message: null,
                issueKind: null,
                availabilityState: 'success',
            })
            return
        }

        if (!this.currentInputs.checkAvailability) {
            this.setState({
                issue: null,
                availabilityState: 'success',
                availabilityMessage: 'Handle is available.',
            })
            this.emitValidation({
                isValid: true,
                message: null,
                issueKind: null,
                availabilityState: 'success',
            })
            return
        }

        this.setState({
            issue: null,
            availabilityState: 'running',
            availabilityMessage: 'Checking availability...',
        })
        this.emitValidation({
            isValid: false,
            message: 'Checking availability...',
            issueKind: null,
            availabilityState: 'running',
        })

        const delayMs =
            this.currentInputs.availabilityCheckDelayMs ??
            DEFAULT_AVAILABILITY_CHECK_DELAY_MS
        this.availabilityTimer = setTimeout(() => {
            this.availabilityTimer = null
            void this.checkAvailability(handle, requestId)
        }, delayMs)
    }

    private async checkAvailability(handle: string, requestId: number) {
        try {
            const isAvailable = await this.currentInputs.checkAvailability!({
                handle,
                currentUserId: this.currentInputs.currentUserId,
            })
            if (this.signal.aborted || requestId !== this.validationRequestId) {
                return
            }

            if (!isAvailable) {
                this.setState({
                    availabilityState: 'error',
                    availabilityMessage: 'This handle is already taken.',
                })
                this.emitValidation({
                    isValid: false,
                    message: 'This handle is already taken.',
                    issueKind: 'taken',
                    availabilityState: 'error',
                })
                return
            }

            this.setState({
                availabilityState: 'success',
                availabilityMessage: 'Handle is available.',
            })
            this.emitValidation({
                isValid: true,
                message: null,
                issueKind: null,
                availabilityState: 'success',
            })
        } catch {
            if (this.signal.aborted || requestId !== this.validationRequestId) {
                return
            }

            this.setState({
                availabilityState: 'error',
                availabilityMessage: 'Could not verify handle availability.',
            })
            this.emitValidation({
                isValid: false,
                message: 'Could not verify handle availability.',
                issueKind: 'checkError',
                availabilityState: 'error',
            })
        }
    }
}
