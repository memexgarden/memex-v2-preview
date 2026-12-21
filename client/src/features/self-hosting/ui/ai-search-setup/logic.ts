import { Effect } from 'effect'
import type { AuthServiceInterface } from '@app/common/features/auth/services/types'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import { Logic } from '@app/common/features/core/logic/logic'
import { runTask } from '@app/common/features/core/logic/logic-task'
import { MEMEX_SERVICES_MIN_BALANCE_MICROS } from '@app/common/features/memex-services/contracts'
import { formatEmbeddingPrice } from '@app/common/features/memex-services/prices'
import type { SearchQualityWarning } from '@app/common/features/search/search-warnings'
import type { InstanceFeatureSettings } from '@app/common/features/self-hosting/feature-settings'
import { LatestRequest } from '@/features/cancellation/latest-request'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import { isNativeHostCapabilityAvailable } from '@/features/ui-environment/host-environment'
import { getApiUrl } from '@/setup/api-url'
import { AdminUpdateRequestError } from '../../admin-update-error'
import type {
    AdminUpdateCredentials,
    AdminUpdateServiceInterface,
} from '../../services/types'
import type { FeatureSettingsReader } from '../../types'
import { MemexGardenFramePlugin } from '../memex-account/frame-plugin'
import { waitForRestartEffect } from '../wait-for-restart'
import type {
    AiSearchPayment,
    AiSearchSetupState,
    AiSearchSetupStep,
} from './types'

export type { AiSearchPayment, AiSearchSetupState, AiSearchSetupStep }

type Inputs = {
    /** What was missing for the last AI search. */
    warning?: SearchQualityWarning
    /** AI search works from now on, or more items were indexed. */
    onReady: () => void
}

type Dependencies = {
    auth: Pick<AuthServiceInterface, 'refreshIdToken'>
    adminUpdate: AdminUpdateServiceInterface
    errorHandling: ErrorHandlingBackgroundRemoteInterface
    features: FeatureSettingsReader
    initialInputs: Inputs
}

/** Sets up how the instance pays for AI search, then offers to index the items saved without it. Memex credits use the memex.garden account setting of the server. */
export class AiSearchSetupLogic extends Logic<
    Dependencies,
    AiSearchSetupState,
    never,
    { frame: MemexGardenFramePlugin }
> {
    readonly instanceUrl = `${getApiUrl()}/dashboard`
    private readonly loadRequest = new LatestRequest(this.signal)
    private readonly prompted = new Set<SearchQualityWarning>()
    private settings: InstanceFeatureSettings | null = null
    private releasePricesHold: (() => void) | null = null

    constructor(deps: Dependencies) {
        super({
            deps,
            plugins: {
                frame: ({ adminUpdate, errorHandling }) =>
                    new MemexGardenFramePlugin({ adminUpdate, errorHandling }),
            },
            initialState: {
                open: false,
                step: 'loading',
                error: null,
                apiKeyError: null,
                payment: 'memex-credits',
                apiKey: '',
                saving: false,
                unindexedItems: 0,
                pdfsWithoutKey: 0,
                backfill: false,
                needsRestart: false,
                ...cachedPrices(deps.features),
                saveKeyState: 'pristine',
                saveKeyError: null,
                openMemexGardenState: 'pristine',
                openMemexGardenError: null,
                finishState: 'pristine',
                finishError: null,
            },
        })
    }

    protected override async onInitialize(): Promise<void> {
        this.registerCleanup(() => {
            this.releasePricesHold?.()
            this.releasePricesHold = null
        })
        this.registerCleanup(
            this.deps.features.subscribe(() =>
                this.setState(cachedPrices(this.deps.features)),
            ),
        )
    }

    protected onInputsChange(): void {
        const { warning } = this.currentInputs
        if (
            (warning !== 'openrouter_key_missing' &&
                warning !== 'memex_credits_exhausted') ||
            this.prompted.has(warning)
        ) {
            return
        }
        this.prompted.add(warning)
        this.open()
    }

    open = (): void => {
        this.setState({ open: true })
        if (this.state.step !== 'restarting') void this.load()
    }

    close = (): void => {
        const { step, backfill } = this.state
        // The refresh at 'ready' ran before the new index had any items.
        if (step === 'ready' && backfill) this.currentInputs.onReady()
        this.setState({
            open: false,
            apiKey: '',
            apiKeyError: null,
            backfill: false,
        })
        this.plugins.frame.close()
    }

    /** A connection works also when the admin leaves before buying credits. */
    private handleConnected = (): void => {
        if (this.state.open) void this.load()
        else this.currentInputs.onReady()
    }

    load = (): Promise<void> => {
        const signal = this.loadRequest.start()
        if (window.location.origin !== getApiUrl()) {
            this.setState({
                step: 'open-instance',
                error: null,
                apiKeyError: null,
            })
            return Promise.resolve()
        }
        this.setState({ step: 'loading', error: null, apiKeyError: null })
        return runTask({
            task: () => this.loadEffect(signal),
            signal,
            deps: this.deps,
            name: 'load',
        }).then(() => undefined)
    }

    private loadEffect(signal: AbortSignal): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const credentials = yield* this.credentialsEffect()
            if (signal.aborted) return
            // The cache records and reports a failure; the copy that needs the price shows it.
            this.releasePricesHold ??=
                this.deps.features.holdPrices(getApiUrl())
            const [settings] = yield* Effect.all(
                [
                    Effect.tryPromise({
                        try: (requestSignal) =>
                            this.deps.adminUpdate.getFeatures({
                                ...credentials,
                                signal: combineSignals(signal, requestSignal),
                            }),
                        catch: (error) => error,
                    }),
                    Effect.promise(() =>
                        this.deps.features
                            .ensurePrices(getApiUrl())
                            .catch(() => undefined),
                    ),
                ],
                { concurrency: 'unbounded' },
            )
            if (signal.aborted) return
            this.settings = settings
            yield* this.showStepEffect(settings, credentials, signal)
        }).pipe(
            Effect.tapError((error) =>
                Effect.sync(() => {
                    if (signal.aborted) return
                    if (
                        error instanceof AdminUpdateRequestError &&
                        (error.statusCode === 401 || error.statusCode === 403)
                    ) {
                        this.setState({ step: 'ask-admin' })
                        return
                    }
                    this.setState({ error: this.report(error, 'load') })
                }),
            ),
        )
    }

    /** Loads memex.garden's prices again; the cache records and reports a failure. */
    retryPrices = (): Promise<void> =>
        this.deps.features.refreshPrices(getApiUrl()).catch(() => undefined)

    private showStepEffect(
        { openRouter, memexServices }: InstanceFeatureSettings,
        credentials: AdminUpdateCredentials,
        signal: AbortSignal,
    ): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            if (openRouter.configured && !openRouter.restartRequired) {
                this.showReady()
                return
            }
            if (!openRouter.configured) {
                if (!memexServices.connected) {
                    this.setState({ step: 'choose' })
                    return
                }
                const { balanceMicros } = yield* Effect.tryPromise({
                    try: (requestSignal) =>
                        this.deps.adminUpdate.getMemexServices({
                            ...credentials,
                            signal: combineSignals(signal, requestSignal),
                        }),
                    catch: (error) => error,
                })
                if (signal.aborted) return
                if (balanceMicros === null) {
                    // The account no longer knows this instance.
                    this.setState({ step: 'choose' })
                    return
                }
                if (balanceMicros < MEMEX_SERVICES_MIN_BALANCE_MICROS) {
                    yield* this.openMemexGardenEffect()
                    return
                }
            }
            const backfill = yield* Effect.tryPromise({
                try: (requestSignal) =>
                    this.deps.adminUpdate.getSearchBackfill({
                        ...credentials,
                        signal: combineSignals(signal, requestSignal),
                    }),
                catch: (error) => error,
            })
            if (signal.aborted) return
            this.setState({
                ...backfill,
                payment: openRouter.configured
                    ? 'openrouter-key'
                    : 'memex-credits',
                needsRestart: openRouter.restartRequired,
            })
            if (backfill.unindexedItems === 0 && !openRouter.restartRequired) {
                this.showReady()
                return
            }
            this.setState({ step: 'backfill' })
        })
    }

    private showReady(backfill = false): void {
        this.setState({ step: 'ready', backfill })
        this.currentInputs.onReady()
    }

    setPayment = (payment: AiSearchPayment): void => {
        this.setState({ payment, error: null })
    }

    setApiKey = (apiKey: string): void => {
        this.setState({ apiKey, error: null, apiKeyError: null })
    }

    back = (): void => {
        this.setState({
            step: 'choose',
            apiKey: '',
            error: null,
            apiKeyError: null,
        })
    }

    submit = (event: { preventDefault(): void }): void => {
        event.preventDefault()
        const { step, payment, unindexedItems } = this.state
        if (step === 'choose') {
            if (payment === 'memex-credits') void this.openMemexGarden()
            else {
                this.setState({
                    step: this.settings?.editable ? 'key' : 'managed',
                    error: null,
                    apiKeyError: null,
                })
            }
        }
        if (step === 'key') void this.saveKey()
        if (step === 'backfill') void this.finish(unindexedItems > 0)
    }

    private saveKey(): Promise<void> {
        const apiKey = this.state.apiKey.trim()
        if (!apiKey || this.state.saving) return Promise.resolve()
        return this.executeTask('saveKey', () => this.saveKeyEffect(apiKey))
    }

    private saveKeyEffect(apiKey: string): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const signal = this.signal
            this.setState({ saving: true, error: null, apiKeyError: null })
            yield* Effect.uninterruptible(
                Effect.gen({ self: this }, function* () {
                    const credentials = yield* this.credentialsEffect()
                    yield* Effect.tryPromise({
                        try: () =>
                            // Rule W: a user's OpenRouter key save finishes after unmount.
                            this.deps.adminUpdate.saveFeature({
                                ...credentials,
                                payload: { setting: 'openRouter', apiKey },
                            }),
                        catch: (error) => error,
                    })
                }).pipe(
                    Effect.tapError((error) =>
                        Effect.sync(() => {
                            const message = this.report(error, 'save-key')
                            const isRejectedKey =
                                error instanceof AdminUpdateRequestError &&
                                error.statusCode === 400
                            this.setState({
                                saving: false,
                                ...(isRejectedKey
                                    ? { apiKeyError: message }
                                    : { error: message }),
                            })
                        }),
                    ),
                ),
            )
            this.setState({ saving: false, apiKey: '' })
            if (signal.aborted) return
            yield* Effect.promise(() => this.load())
        })
    }

    private openMemexGarden(): Promise<void> {
        return this.executeTask('openMemexGarden', () =>
            this.openMemexGardenEffect(),
        )
    }

    private openMemexGardenEffect(): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            // The app stores do not allow the sale of credits inside the app.
            if (isNativeHostCapabilityAvailable(window, 'nativePurchases')) {
                this.setState({ step: 'open-instance' })
                return
            }
            if (this.state.saving) return
            const signal = this.signal
            this.setState({ saving: true, error: null })
            yield* Effect.gen({ self: this }, function* () {
                yield* this.plugins.frame.openEffect({
                    credentials: this.credentialsEffect,
                    onConnected: this.handleConnected,
                })
                if (signal.aborted) return
                this.setState({ step: 'memex-garden' })
            }).pipe(
                Effect.catch((error) =>
                    Effect.sync(() => {
                        this.setState({
                            error: this.report(error, 'request-connection'),
                        })
                    }),
                ),
                Effect.ensuring(
                    Effect.sync(() => this.setState({ saving: false })),
                ),
            )
        })
    }

    finishWithoutBackfill = (): void => {
        void this.finish(false)
    }

    private finish(backfill: boolean): Promise<void> {
        const { settings } = this
        const { step, saving, needsRestart } = this.state
        if (step !== 'backfill' || saving || !settings) {
            return Promise.resolve()
        }
        if (!backfill && !needsRestart) {
            this.showReady()
            return Promise.resolve()
        }
        return this.executeTask('finish', () =>
            this.finishEffect(backfill, settings, needsRestart),
        )
    }

    private finishEffect(
        backfill: boolean,
        settings: InstanceFeatureSettings,
        needsRestart: boolean,
    ): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const signal = this.signal
            this.setState(
                needsRestart
                    ? { step: 'restarting', error: null, backfill }
                    : { saving: true, error: null },
            )
            const credentials = yield* Effect.uninterruptible(
                Effect.gen({ self: this }, function* () {
                    const nextCredentials = yield* this.credentialsEffect()
                    if (backfill) {
                        yield* Effect.tryPromise({
                            try: () =>
                                // Rule W: a chosen backfill is queued even when the page closes.
                                this.deps.adminUpdate.queueSearchBackfill(
                                    nextCredentials,
                                ),
                            catch: (error) => error,
                        })
                    }
                    if (needsRestart) {
                        yield* Effect.tryPromise({
                            try: () =>
                                // Rule W: saved settings work only after the restart, also when the page closes.
                                this.deps.adminUpdate.restart(nextCredentials),
                            catch: (error) => error,
                        })
                    }
                    return nextCredentials
                }),
            )
            if (!needsRestart) {
                if (!signal.aborted) this.showReady(backfill)
                return
            }
            const restarted = yield* waitForRestartEffect({
                service: this.deps.adminUpdate,
                credentials,
                startedAt: settings.startedAt,
                signal,
            })
            if (!restarted || signal.aborted) return
            this.setState({ step: 'ready' })
            this.currentInputs.onReady()
        }).pipe(
            Effect.tapError((error) =>
                Effect.sync(() => {
                    this.setState({
                        step: 'backfill',
                        error: this.report(error, 'finish'),
                    })
                }),
            ),
            Effect.ensuring(
                Effect.sync(() => this.setState({ saving: false })),
            ),
        )
    }

    private credentialsEffect = (): Effect.Effect<
        AdminUpdateCredentials,
        unknown
    > =>
        Effect.gen({ self: this }, function* () {
            const session = yield* Effect.tryPromise({
                try: () => this.deps.auth.refreshIdToken(),
                catch: (error) => error,
            })
            return {
                publicOrigin: getApiUrl(),
                accessToken: session.accessToken,
            }
        })

    private report(error: unknown, action: string): string {
        this.deps.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: `self-hosting:ai-search-setup-${action}`,
                errorClass: 'yellow',
            },
        })
        return error instanceof Error ? error.message : String(error)
    }
}

function cachedPrices(
    features: FeatureSettingsReader,
): Pick<AiSearchSetupState, 'embeddingPrice' | 'pricesError'> {
    const { pricesByOrigin, pricesLoadErrorByOrigin } = features.state
    const prices = pricesByOrigin[getApiUrl()]
    return {
        embeddingPrice: prices ? formatEmbeddingPrice(prices) : null,
        pricesError: prices
            ? null
            : (pricesLoadErrorByOrigin[getApiUrl()] ?? null),
    }
}
