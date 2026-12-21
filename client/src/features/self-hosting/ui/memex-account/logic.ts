import { Effect } from 'effect'
import type { AuthServiceInterface } from '@app/common/features/auth/services/types'
import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import {
    formatAiSearchEstimate,
    formatEmbeddingPrice,
    type MemexPrices,
} from '@app/common/features/memex-services/prices'
import type { InstanceMemexServices } from '@app/common/features/self-hosting/feature-settings'
import { ConfirmationDialogLogic } from '@/features/core/ui/components/confirmation-dialog/logic'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import {
    getSelfHostedCreditPriceItems,
    type CreditPriceItem,
} from '@/features/entitlements/ui/credit-price-rows'
import { isNativeHostCapabilityAvailable } from '@/features/ui-environment/host-environment'
import type {
    AdminUpdateCredentials,
    AdminUpdateServiceInterface,
} from '../../services/types'
import type { FeatureSettingsReader } from '../../types'
import type { AdminActionMessage } from '../self-hosting-admin-logic'
import { MemexGardenFramePlugin } from './frame-plugin'

type Inputs = {
    auth: Pick<AuthServiceInterface, 'refreshIdToken'>
    publicOrigin: string
    /** The account changed, so the feature settings load again. */
    onChange: () => void
    /** As the feature settings report it; the AI search setup can connect the account too. */
    connected: boolean
}

export type MemexAccountState = {
    /** From the `selfHostingFeatures` cache, for this instance's origin. Null until it has loaded. */
    account: InstanceMemexServices | null
    loadError: string | null
    /** memex.garden's prices, as this server reads them there. Null until they have loaded. */
    prices: {
        items: readonly CreditPriceItem[]
        /** What a credit pack buys in AI search. */
        estimate: string
        embeddingPrice: string
    } | null
    pricesLoadError: string | null
    error: AdminActionMessage | null
    /** The memex.garden frame works only on the page of the server itself, and not in the app: the app stores do not allow the sale of credits. */
    canSignIn: boolean
    editingKey: boolean
    apiKey: string
    savingKey: boolean
    requesting: boolean
    disconnecting: boolean
    connectState: TaskState
    connectError: string | null
    saveKeyState: TaskState
    saveKeyError: string | null
    disconnectState: TaskState
    disconnectError: string | null
    refreshState: TaskState
    refreshError: string | null
}

type Dependencies = {
    adminUpdate: AdminUpdateServiceInterface
    errorHandling: ErrorHandlingBackgroundRemoteInterface
    features: FeatureSettingsReader
    initialInputs: Inputs
}

const ACTION = 'memex-account'

/** The memex.garden account that pays for what this server fetches: a sign-in in the memex.garden frame, or an account API key. */
export class MemexAccountLogic extends Logic<
    Dependencies,
    MemexAccountState,
    never,
    { confirmation: ConfirmationDialogLogic; frame: MemexGardenFramePlugin }
> {
    private releaseHold: (() => void) | null = null
    private releasePricesHold: (() => void) | null = null

    constructor(deps: Dependencies) {
        super({
            deps,
            plugins: {
                confirmation: () => new ConfirmationDialogLogic({}),
                frame: ({ adminUpdate, errorHandling }) =>
                    new MemexGardenFramePlugin({ adminUpdate, errorHandling }),
            },
            initialState: {
                ...cachedAccount(
                    deps.features,
                    deps.initialInputs.publicOrigin,
                ),
                ...cachedPrices(deps.features, deps.initialInputs.publicOrigin),
                error: null,
                canSignIn:
                    window.location.origin ===
                        new URL(deps.initialInputs.publicOrigin).origin &&
                    !isNativeHostCapabilityAvailable(window, 'nativePurchases'),
                editingKey: false,
                apiKey: '',
                savingKey: false,
                requesting: false,
                disconnecting: false,
                connectState: 'pristine',
                connectError: null,
                saveKeyState: 'pristine',
                saveKeyError: null,
                disconnectState: 'pristine',
                disconnectError: null,
                refreshState: 'pristine',
                refreshError: null,
            },
        })
    }

    protected override async onInitialize(): Promise<void> {
        this.registerCleanup(() => {
            this.releaseHold?.()
            this.releaseHold = null
            this.releasePricesHold?.()
            this.releasePricesHold = null
        })
        this.registerCleanup(
            this.deps.features.subscribe(() => this.showCached()),
        )
        this.showCached()
        await Promise.all([this.holdAccount(), this.holdPrices()])
    }

    protected onInputsChange(previous: Inputs): void {
        const { connected, publicOrigin } = this.currentInputs
        if (publicOrigin !== previous.publicOrigin) {
            this.showCached()
            void this.holdAccount()
            void this.holdPrices()
            return
        }
        const shown = (this.state.account?.balanceMicros ?? null) !== null
        if (connected !== previous.connected && connected !== shown) {
            void this.load()
        }
    }

    /** A key that a Logic holds stays fresh; one that it released loads again in the background on the next visit. The cache reports a failure. */
    private holdAccount(): Promise<void> {
        const { publicOrigin } = this.currentInputs
        this.releaseHold?.()
        this.releaseHold = this.deps.features.holdMemexAccount(publicOrigin)
        return this.deps.features
            .ensureMemexAccount(publicOrigin)
            .catch(() => undefined)
    }

    /** As holdAccount, for memex.garden's prices. */
    private holdPrices(): Promise<void> {
        const { publicOrigin } = this.currentInputs
        this.releasePricesHold?.()
        this.releasePricesHold = this.deps.features.holdPrices(publicOrigin)
        return this.deps.features
            .ensurePrices(publicOrigin)
            .catch(() => undefined)
    }

    private showCached(): void {
        this.setState(
            cachedPrices(this.deps.features, this.currentInputs.publicOrigin),
        )
        this.showCachedAccount()
    }

    private showCachedAccount(): void {
        const cached = cachedAccount(
            this.deps.features,
            this.currentInputs.publicOrigin,
        )
        // Once the account shows, a failed refresh shows as the error of the section.
        this.setState(
            cached.account && cached.loadError
                ? {
                      account: cached.account,
                      loadError: null,
                      error: { action: ACTION, message: cached.loadError },
                  }
                : cached,
        )
    }

    /** Loads the account again; the cache records and reports a failure. */
    load = (): Promise<void> =>
        this.deps.features
            .refreshMemexAccount(this.currentInputs.publicOrigin)
            .catch(() => undefined)

    /** Loads memex.garden's prices again; the cache records and reports a failure. */
    loadPrices = (): Promise<void> =>
        this.deps.features
            .refreshPrices(this.currentInputs.publicOrigin)
            .catch(() => undefined)

    /** Opens the memex.garden frame: sign in, or buy credits for the signed-in account. */
    connect = (): Promise<void> =>
        this.executeTask('connect', () => this.connectEffect())

    private connectEffect(): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            this.setState({ requesting: true, error: null })
            yield* this.plugins.frame.openEffect({
                credentials: this.credentialsEffect,
                onConnected: () => void this.refresh(),
            })
        }).pipe(
            Effect.tapError((error) =>
                Effect.sync(() => {
                    this.setState({
                        error: {
                            action: ACTION,
                            message: this.report(error, 'connect'),
                        },
                    })
                }),
            ),
            Effect.ensuring(
                Effect.sync(() => this.setState({ requesting: false })),
            ),
        )
    }

    setEditingKey = (editingKey: boolean): void => {
        this.setState({ editingKey, apiKey: '', error: null })
    }

    setApiKey = (apiKey: string): void => {
        this.setState({ apiKey, error: null })
    }

    saveApiKey = (event: { preventDefault(): void }): void => {
        event.preventDefault()
        const apiKey = this.state.apiKey.trim()
        if (!apiKey || this.state.savingKey) return
        void this.executeTask('saveKey', () => this.writeApiKeyEffect(apiKey))
    }

    private writeApiKeyEffect(apiKey: string): Effect.Effect<void, unknown> {
        return Effect.uninterruptible(
            Effect.gen({ self: this }, function* () {
                const signal = this.signal
                this.setState({ savingKey: true, error: null })
                yield* this.deps.features.saveMemexApiKeyEffect(
                    this.currentInputs.publicOrigin,
                    apiKey,
                )
                this.setState({ apiKey: '', editingKey: false })
                if (!signal.aborted) this.currentInputs.onChange()
            }).pipe(
                Effect.tapError((error) =>
                    Effect.sync(() => {
                        this.setState({
                            error: {
                                action: ACTION,
                                message: this.report(error, 'save-key'),
                            },
                        })
                    }),
                ),
                Effect.ensuring(
                    Effect.sync(() => this.setState({ savingKey: false })),
                ),
            ),
        )
    }

    disconnect = (): Promise<void> =>
        this.executeTask('disconnect', () => this.disconnectEffect())

    private disconnectEffect(): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const signal = this.signal
            const confirmed = yield* Effect.promise(() =>
                this.plugins.confirmation.request({
                    title: 'Disconnect the memex.garden account?',
                    description:
                        'This server can no longer use its credits for AI search and social content.',
                    confirmLabel: 'Disconnect',
                }),
            )
            if (signal.aborted || !confirmed || this.state.disconnecting) return
            yield* Effect.uninterruptible(
                Effect.gen({ self: this }, function* () {
                    this.setState({ disconnecting: true, error: null })
                    yield* this.deps.features.disconnectMemexAccountEffect(
                        this.currentInputs.publicOrigin,
                    )
                    if (!signal.aborted) this.currentInputs.onChange()
                }).pipe(
                    Effect.tapError((error) =>
                        Effect.sync(() => {
                            this.setState({
                                error: {
                                    action: ACTION,
                                    message: this.report(error, 'disconnect'),
                                },
                            })
                        }),
                    ),
                    Effect.ensuring(
                        Effect.sync(() =>
                            this.setState({ disconnecting: false }),
                        ),
                    ),
                ),
            )
        })
    }

    private refresh(): Promise<void> {
        return this.executeTask('refresh', () =>
            Effect.gen({ self: this }, function* () {
                const signal = this.signal
                yield* Effect.promise(() => this.load())
                if (!signal.aborted) this.currentInputs.onChange()
            }),
        )
    }

    private credentialsEffect = (): Effect.Effect<
        AdminUpdateCredentials,
        unknown
    > =>
        Effect.gen({ self: this }, function* () {
            const { auth, publicOrigin } = this.currentInputs
            const session = yield* Effect.tryPromise({
                try: () => auth.refreshIdToken(),
                catch: (error) => error,
            })
            return {
                publicOrigin,
                accessToken: session.accessToken,
            }
        })

    private report(error: unknown, action: string): string {
        this.deps.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: `self-hosting:memex-account-${action}`,
                errorClass: 'yellow',
            },
        })
        return error instanceof Error ? error.message : String(error)
    }
}

function cachedAccount(
    features: FeatureSettingsReader,
    publicOrigin: string,
): Pick<MemexAccountState, 'account' | 'loadError'> {
    const { memexAccountByOrigin, memexAccountLoadErrorByOrigin } =
        features.state
    return {
        account: memexAccountByOrigin[publicOrigin] ?? null,
        loadError: memexAccountLoadErrorByOrigin[publicOrigin] ?? null,
    }
}

type ShownPrices = NonNullable<MemexAccountState['prices']>

// By the cached price list, so a cache update that keeps the list keeps the same rows.
const shownPrices = new WeakMap<MemexPrices, ShownPrices>()

function cachedPrices(
    features: FeatureSettingsReader,
    publicOrigin: string,
): Pick<MemexAccountState, 'prices' | 'pricesLoadError'> {
    const { pricesByOrigin, pricesLoadErrorByOrigin } = features.state
    const pricesLoadError = pricesLoadErrorByOrigin[publicOrigin] ?? null
    const prices = pricesByOrigin[publicOrigin]
    if (!prices) return { prices: null, pricesLoadError }
    let shown = shownPrices.get(prices)
    if (!shown) {
        shown = {
            items: getSelfHostedCreditPriceItems(prices),
            estimate: formatAiSearchEstimate(prices),
            embeddingPrice: formatEmbeddingPrice(prices),
        }
        shownPrices.set(prices, shown)
    }
    return { prices: shown, pricesLoadError }
}
