import { Effect } from 'effect'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { toastManager } from '@/features/core/ui/coss/toast'
import { forceKindleImportSync } from '../start-login-flow'
import type { KindleLoginCompleteOverlayProps } from './login-complete-overlay'

const DEFAULT_SYNCS_PER_DAY = 24

export interface KindleLoginCompleteOverlayLogicState {
    syncsPerDay: number
    isFrequencySelectOpen: boolean
    loadStatusState: TaskState
    loadStatusError: string | null
    startSyncState: TaskState
    startSyncError: string | null
}

export class KindleLoginCompleteOverlayLogic extends Logic<
    Pick<
        KindleLoginCompleteOverlayProps & { browserWindow: Window },
        'bgModules' | 'browserWindow'
    > & {
        services: { logger: LoggerServiceInterface }
        initialInputs: Omit<
            KindleLoginCompleteOverlayProps & { browserWindow: Window },
            'bgModules' | 'browserWindow'
        >
    },
    KindleLoginCompleteOverlayLogicState
> {
    constructor(
        deps: Pick<
            KindleLoginCompleteOverlayProps & { browserWindow: Window },
            'bgModules' | 'browserWindow'
        > & {
            services: { logger: LoggerServiceInterface }
            initialInputs: Omit<
                KindleLoginCompleteOverlayProps & { browserWindow: Window },
                'bgModules' | 'browserWindow'
            >
        },
    ) {
        super({
            deps,
            initialState: {
                syncsPerDay: DEFAULT_SYNCS_PER_DAY,
                isFrequencySelectOpen: false,
                loadStatusState: 'pristine',
                loadStatusError: null,
                startSyncState: 'pristine',
                startSyncError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        const signal = this.signal
        await this.executeTask('loadStatus', () =>
            Effect.tryPromise({
                try: async () => {
                    try {
                        const currentStatus =
                            await this.deps.bgModules.kindleImport.getStatus()
                        if (signal.aborted) {
                            return
                        }
                        this.setState({
                            syncsPerDay:
                                currentStatus.settings?.syncsPerDay ??
                                DEFAULT_SYNCS_PER_DAY,
                        })
                    } catch (error) {
                        if (signal.aborted) {
                            return
                        }
                        this.deps.bgModules.errorHandling.events.emitDetached({
                            type: 'captureError',
                            error,
                            options: {
                                context: 'kindle-import:load-sync-status',
                                errorClass: 'yellow',
                            },
                        })
                        this.deps.services.logger.error(
                            'Failed to load Kindle sync status',
                            { error },
                        )
                        throw error
                    }
                },
                catch: (error) => error,
            }),
        )
    }

    setFrequencySelectOpen = (isFrequencySelectOpen: boolean): void => {
        this.setState({ isFrequencySelectOpen })
    }

    closeFrequencySelect = (): void => this.setFrequencySelectOpen(false)

    /** Opening goes through this Logic; closing goes to the overlay, which may refuse it. */
    handleFrequencySelectOpenChange = <Details>(
        open: boolean,
        details: Details,
        overlay: { onOpenChange(open: boolean, details: Details): void },
    ): void => {
        if (open) this.setFrequencySelectOpen(true)
        else overlay.onOpenChange(open, details)
    }

    selectSyncsPerDay = (value: string | number | null): void => {
        if (value !== null) {
            this.setSyncsPerDay(Number(value))
        }
    }

    setSyncsPerDay = (syncsPerDay: number): void => {
        this.setState({ syncsPerDay })
    }

    startFirstSync = (): void => {
        void this.executeTask('startSync', async () => {
            const { displayMode = 'onboarding' } = this.currentInputs
            const { syncsPerDay } = this.state
            if (displayMode !== 'popup') {
                this.currentInputs.onClose()
            }

            await this.deps.bgModules.kindleImport
                .updateSettings({
                    enabled: true,
                    marketplaceDomain: this.currentInputs.marketplaceDomain,
                    resume: true,
                    syncsPerDay,
                })
                .then(() => {
                    if (displayMode !== 'popup') {
                        this.currentInputs.onFirstSyncStarted?.({
                            marketplaceDomain:
                                this.currentInputs.marketplaceDomain,
                            syncsPerDay,
                        })
                    }

                    return forceKindleImportSync({
                        bgModules: this.deps.bgModules,
                        bridgeService: this.currentInputs.bridgeService,
                        marketplaceDomain: this.currentInputs.marketplaceDomain,
                    })
                })
                .then(() => {
                    if (displayMode === 'popup') {
                        this.deps.browserWindow.close()
                    }
                })
                .catch((error) => {
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: 'kindle-import:start-first-sync',
                            errorClass: 'yellow',
                        },
                    })
                    if (displayMode !== 'popup') {
                        toastManager.add({
                            title: 'Could not start the first Kindle sync',
                            description:
                                error instanceof Error
                                    ? error.message
                                    : undefined,
                            type: 'error',
                        })
                    }
                    this.deps.services.logger.error(
                        'First Kindle sync could not be started',
                        { error },
                    )
                    throw error
                })
        })
    }
}
