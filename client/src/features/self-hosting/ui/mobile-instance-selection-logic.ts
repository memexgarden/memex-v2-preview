import { Logic } from '@app/common/features/core/logic/logic'
import { generateUUID } from '@app/common/utils/generate-uuid'
import {
    getMemexInstanceDisplayName,
    normalizeMemexInstanceOriginInput,
} from '@app/common/features/self-hosting/endpoints'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { getNativeHostEnvironment } from '@/features/ui-environment/host-environment'
import type { MobileInstanceBridgeServiceInterface } from '../types'
import {
    MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE,
    MOBILE_SELECT_INSTANCE_RESULT_EVENT_TYPE,
    type MobileSelectInstanceBridgeRequest,
    type MobileSelectInstanceBridgeResult,
} from './mobile-instance-bridge'

type Dependencies = {
    bgModules: Pick<ExtUIContextType['bgModules'], 'errorHandling'>
    mobileInstanceBridge: MobileInstanceBridgeServiceInterface
}

/** What the auth screen offers: connect a self-hosted instance, or go back to the shell's default deployment. */
export type MobileInstanceSelectionOffer =
    | { kind: 'connect' }
    | { kind: 'default'; label: string }

export interface MobileInstanceSelectionLogicState {
    offer: MobileInstanceSelectionOffer | null
    isFormOpen: boolean
    originInput: string
    /** Set while the shell switches the instance; a successful switch reloads the app. */
    pendingRequestId: string | null
    error: string | null
}

const INVALID_ORIGIN_INPUT_ERROR =
    'Enter a valid address, for example memex.example.com.'

const resolveOffer = (): {
    offer: MobileInstanceSelectionOffer | null
    error?: unknown
} => {
    if (typeof window === 'undefined') return { offer: null }
    const environment = getNativeHostEnvironment(window)
    if (
        environment?.capabilities.nativeInstanceSelection !== true ||
        !environment.instance
    ) {
        return { offer: null }
    }
    if (environment.instance.selectedOrigin === null) {
        return { offer: { kind: 'connect' } }
    }
    try {
        const defaultOrigin = new URL(environment.instance.defaultOrigin).origin
        return {
            offer: {
                kind: 'default',
                label: `Use ${getMemexInstanceDisplayName(defaultOrigin)}`,
            },
        }
    } catch (error) {
        return { offer: null, error }
    }
}

/**
 * Lets the auth screen inside the mobile shell switch the instance the shell
 * loads. The shell owns the switch: it validates the instance, stores it and
 * reloads the app, or reports a failure back to this page.
 */
export class MobileInstanceSelectionLogic extends Logic<
    Dependencies,
    MobileInstanceSelectionLogicState
> {
    private readonly offerError: unknown

    constructor(deps: Dependencies) {
        const resolution = resolveOffer()
        super({
            deps,
            initialState: {
                offer: resolution.offer,
                isFormOpen: false,
                originInput: '',
                pendingRequestId: null,
                error: null,
            },
        })
        this.offerError = resolution.error
    }

    protected async onInitialize(): Promise<void> {
        if (this.offerError) {
            this.captureError(
                this.offerError,
                'self-hosting:mobile-instance-default-origin',
            )
        }
        if (!this.state.offer) return
        window.addEventListener(
            MOBILE_SELECT_INSTANCE_RESULT_EVENT_TYPE,
            this.handleResult,
            { signal: this.signal },
        )
    }

    openForm = (): void => {
        this.setState({ isFormOpen: true, error: null })
    }

    /** Also stops waiting for a pending switch; a late result for it is ignored. */
    closeForm = (): void => {
        this.setState({
            isFormOpen: false,
            originInput: '',
            pendingRequestId: null,
            error: null,
        })
    }

    setOriginInput = (value: string): void => {
        this.setState({ originInput: value, error: null })
    }

    submitForm = (event: { preventDefault(): void }): void => {
        event.preventDefault()
        this.connect()
    }

    connect = (): void => {
        if (this.state.pendingRequestId) return
        const origin = this.state.originInput.trim()
        try {
            normalizeMemexInstanceOriginInput(origin)
        } catch (error) {
            this.setState({
                error:
                    error instanceof TypeError
                        ? INVALID_ORIGIN_INPUT_ERROR
                        : error instanceof Error
                          ? error.message
                          : String(error),
            })
            return
        }
        this.requestInstance(origin)
    }

    returnToDefault = (): void => {
        if (this.state.pendingRequestId) return
        this.requestInstance(null)
    }

    focusOriginInput = (element: HTMLInputElement | null): void => {
        element?.focus()
    }

    private requestInstance(origin: string | null): void {
        const requestId = generateUUID()
        this.setState({ pendingRequestId: requestId, error: null })
        try {
            const request: MobileSelectInstanceBridgeRequest = {
                type: MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE,
                requestId,
                origin,
            }
            // oxlint-disable-next-line unicorn/require-post-message-target-origin -- MobileInstanceBridgeService.postMessage wraps ReactNativeWebView and takes no targetOrigin
            this.deps.mobileInstanceBridge.postMessage(JSON.stringify(request))
        } catch (error) {
            this.captureError(error, 'self-hosting:mobile-instance-request')
            this.setState({
                pendingRequestId: null,
                error: 'Could not reach the Memex app. Please try again.',
            })
        }
    }

    private handleResult = (event: Event): void => {
        const detail = (event as CustomEvent<MobileSelectInstanceBridgeResult>)
            .detail
        if (!detail || detail.requestId !== this.state.pendingRequestId) return
        // The shell already captured this failure; the page only shows it.
        this.setState({ pendingRequestId: null, error: detail.error })
    }

    private captureError(error: unknown, context: string): void {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: { context, errorClass: 'yellow' },
        })
    }
}
