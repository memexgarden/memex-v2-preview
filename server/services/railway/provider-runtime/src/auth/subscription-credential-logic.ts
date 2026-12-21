import { randomUUID } from 'node:crypto'
import { watch } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { AiRuntimeConnection } from '../types'
import {
    AiRuntimeStorage,
    type AiRuntimeConnectionCredential,
} from '../storage/ai-runtime-storage'
import { SubscriptionCredentialFiles } from '../storage/subscription-credential-files'
import {
    InvalidSubscriptionCredentialError,
    captureClaudeCredential,
    captureCodexCredential,
    captureMuseCredential,
    readSubscriptionRefreshToken,
    restoreNativeHomeBundle,
    subscriptionCredentialExpiresAt,
} from '../state/native-home-bundle'
import { MUSE_AUTH_FILE } from '../execution/muse-host'
import { subscriptionAuthenticationFailure } from './subscription-auth-failure'
import type { SubscriptionTokenRefresher } from './subscription-token-refresh'

export const DEFAULT_PRE_CLI_REFRESH_LEAD_MS = 10 * 60_000
const REFRESH_CLAIM_LEASE_SECONDS = 60
const REFRESH_CLAIM_WAIT_TIMEOUT_MS = 45_000
const REFRESH_CLAIM_POLL_INTERVAL_MS = 350

export interface RefreshSubscriptionConnectionResult {
    credential: AiRuntimeConnectionCredential
    refreshed: boolean
}

function awaitWithSignal<T>(
    promise: Promise<T>,
    signal?: AbortSignal,
): Promise<T> {
    if (!signal) return promise
    if (signal.aborted) {
        return Promise.reject(
            signal.reason instanceof Error
                ? signal.reason
                : new Error('Operation aborted'),
        )
    }
    return new Promise<T>((resolve, reject) => {
        const onAbort = () => {
            reject(
                signal.reason instanceof Error
                    ? signal.reason
                    : new Error('Operation aborted'),
            )
        }
        signal.addEventListener('abort', onAbort, { once: true })
        promise.then(
            (value) => {
                signal.removeEventListener('abort', onAbort)
                resolve(value)
            },
            (error) => {
                signal.removeEventListener('abort', onAbort)
                reject(error)
            },
        )
    })
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
        return Promise.reject(
            signal.reason instanceof Error
                ? signal.reason
                : new Error('Operation aborted'),
        )
    }
    return new Promise<void>((resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timer)
            reject(
                signal?.reason instanceof Error
                    ? signal.reason
                    : new Error('Operation aborted'),
            )
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
        }, ms)
        timer.unref()
        signal?.addEventListener('abort', onAbort, { once: true })
    })
}

export interface SubscriptionCredentialLease {
    path: string
    connection: AiRuntimeConnection
    credential: string
    signal: AbortSignal
    flush(): Promise<void>
    confirmValidation(): Promise<void>
    requireReauthentication(): Promise<void>
    close(): Promise<void>
}

export interface SubscriptionCredentialOwner {
    acquire(params: {
        userId: string
        connectionId: string
        connectionCredential?: AiRuntimeConnectionCredential
        forValidation?: boolean
        prepare?: (path: string) => Promise<void>
    }): Promise<SubscriptionCredentialLease>
    refreshConnectionIfNeeded?(params: {
        userId: string
        connectionId: string
        connectionCredential?: AiRuntimeConnectionCredential
        refreshLeadMs?: number
        keepAliveAfterMs?: number
        force?: boolean
        signal?: AbortSignal
    }): Promise<RefreshSubscriptionConnectionResult>
    shutdown(): void
}

/** Independent native homes; credential writes are fenced by their read version. */
export class SubscriptionCredentialLogic implements SubscriptionCredentialOwner {
    private readonly shutdownController = new AbortController()
    private readonly active = new Set<AbortController>()
    private readonly inFlightRefreshes = new Map<
        string,
        Promise<RefreshSubscriptionConnectionResult>
    >()

    constructor(
        private readonly storage: AiRuntimeStorage,
        private readonly files: SubscriptionCredentialFiles,
        private readonly refresher: SubscriptionTokenRefresher,
    ) {}

    hasActiveRefreshes(): boolean {
        return this.inFlightRefreshes.size > 0
    }

    shutdown(): void {
        this.shutdownController.abort(
            new Error('Provider runtime is shutting down'),
        )
        for (const controller of this.active) {
            controller.abort(new Error('Provider runtime is shutting down'))
        }
    }

    /**
     * Single-flight OAuth token refresh for a subscription connection.
     * Coordinates both in-process callers and concurrent runtime replicas via a
     * Postgres row-locked claim so a single-use refresh token is never rotated
     * concurrently. Safe for both pre-CLI launch checks and scheduled keep-alive:
     * `keepAliveAfterMs` also refreshes a credential last persisted longer ago,
     * and is re-checked after the claim so replicas adopt each other's refresh.
     */
    async refreshConnectionIfNeeded(params: {
        userId: string
        connectionId: string
        connectionCredential?: AiRuntimeConnectionCredential
        refreshLeadMs?: number
        keepAliveAfterMs?: number
        force?: boolean
        signal?: AbortSignal
    }): Promise<RefreshSubscriptionConnectionResult> {
        this.shutdownController.signal.throwIfAborted()
        params.signal?.throwIfAborted()
        const leadMs = params.refreshLeadMs ?? DEFAULT_PRE_CLI_REFRESH_LEAD_MS
        const initial =
            params.connectionCredential ??
            (await this.storage.getConnectionCredential(
                params.userId,
                params.connectionId,
            ))
        if (
            initial.connection.userId !== params.userId ||
            initial.connection.id !== params.connectionId
        ) {
            throw new Error('Subscription credential account mismatch')
        }
        if (
            !this.needsRefresh(initial, {
                leadMs,
                keepAliveAfterMs: params.keepAliveAfterMs,
                force: params.force === true,
            })
        ) {
            return { credential: initial, refreshed: false }
        }

        while (true) {
            this.shutdownController.signal.throwIfAborted()
            params.signal?.throwIfAborted()
            const existing = this.inFlightRefreshes.get(params.connectionId)
            if (existing) {
                const result = await awaitWithSignal(existing, params.signal)
                if (
                    !params.force ||
                    result.refreshed ||
                    !this.needsRefresh(result.credential, {
                        leadMs,
                        keepAliveAfterMs: params.keepAliveAfterMs,
                        force: false,
                    })
                ) {
                    return result
                }
                continue
            }
            const flight = this.runLockedRefresh({
                userId: params.userId,
                connectionId: params.connectionId,
                leadMs,
                keepAliveAfterMs: params.keepAliveAfterMs,
                force: params.force === true,
            }).finally(() => {
                if (
                    this.inFlightRefreshes.get(params.connectionId) === flight
                ) {
                    this.inFlightRefreshes.delete(params.connectionId)
                }
            })
            // Avoid unhandled rejections if the initiating caller aborts before
            // the shared single-flight refresh settles.
            void flight.catch(() => undefined)
            this.inFlightRefreshes.set(params.connectionId, flight)
            return awaitWithSignal(flight, params.signal)
        }
    }

    private needsRefresh(
        stored: AiRuntimeConnectionCredential,
        options: { leadMs: number; keepAliveAfterMs?: number; force: boolean },
    ): boolean {
        if (stored.connection.authMode !== 'subscription') return false
        const provider = stored.connection.provider
        if (provider !== 'claude' && provider !== 'codex') return false
        if (options.force) return true
        if (options.keepAliveAfterMs !== undefined) {
            const persistedAt = stored.credentialPersistedAt
                ? Date.parse(stored.credentialPersistedAt)
                : NaN
            if (
                !Number.isFinite(persistedAt) ||
                persistedAt <= Date.now() - options.keepAliveAfterMs
            )
                return true
        }
        const expiresAt = subscriptionCredentialExpiresAt(
            provider,
            stored.credential,
        )
        if (provider === 'claude') {
            return (
                expiresAt === undefined ||
                expiresAt <= Date.now() + options.leadMs
            )
        }
        return (
            expiresAt !== undefined && expiresAt <= Date.now() + options.leadMs
        )
    }

    private async runLockedRefresh(params: {
        userId: string
        connectionId: string
        leadMs: number
        keepAliveAfterMs?: number
        force: boolean
    }): Promise<RefreshSubscriptionConnectionResult> {
        const claimToken = randomUUID()
        const deadline = Date.now() + REFRESH_CLAIM_WAIT_TIMEOUT_MS
        let claimed = false

        try {
            while (!claimed) {
                this.shutdownController.signal.throwIfAborted()
                const attempt = await this.storage.claimSubscriptionRefresh({
                    userId: params.userId,
                    connectionId: params.connectionId,
                    claimToken,
                    leaseSeconds: REFRESH_CLAIM_LEASE_SECONDS,
                })
                if (attempt.claimed) {
                    claimed = true
                    break
                }
                if (Date.now() >= deadline) {
                    throw new Error(
                        'Timed out waiting for another runtime instance to finish refreshing subscription credentials',
                    )
                }
                await sleepWithSignal(
                    REFRESH_CLAIM_POLL_INTERVAL_MS +
                        Math.floor(Math.random() * 150),
                    this.shutdownController.signal,
                )
                const observed = await this.storage.getConnectionCredential(
                    params.userId,
                    params.connectionId,
                )
                if (observed.connection.status !== 'connected') {
                    throw new Error(
                        `${observed.connection.provider} connection requires authentication`,
                    )
                }
                if (
                    !params.force &&
                    !this.needsRefresh(observed, {
                        leadMs: params.leadMs,
                        keepAliveAfterMs: params.keepAliveAfterMs,
                        force: false,
                    })
                ) {
                    console.warn(
                        '[provider-runtime] subscription_credential_refresh_adopted',
                        {
                            connectionId: params.connectionId,
                            provider: observed.connection.provider,
                            version: observed.credentialVersion,
                        },
                    )
                    return { credential: observed, refreshed: false }
                }
            }

            const latest = await this.storage.getConnectionCredential(
                params.userId,
                params.connectionId,
            )
            if (
                latest.connection.userId !== params.userId ||
                latest.connection.id !== params.connectionId
            ) {
                throw new Error('Subscription credential account mismatch')
            }
            const provider = latest.connection.provider
            if (
                latest.connection.authMode !== 'subscription' ||
                (provider !== 'claude' && provider !== 'codex')
            ) {
                return { credential: latest, refreshed: false }
            }
            if (latest.connection.status !== 'connected') {
                throw new Error(
                    `${provider} connection requires authentication`,
                )
            }
            if (
                !this.needsRefresh(latest, {
                    leadMs: params.leadMs,
                    keepAliveAfterMs: params.keepAliveAfterMs,
                    force: params.force,
                })
            ) {
                return { credential: latest, refreshed: false }
            }

            const previousExpiresAt = subscriptionCredentialExpiresAt(
                provider,
                latest.credential,
            )
            const previousRefreshToken = readSubscriptionRefreshToken(
                provider,
                latest.credential,
            )
            console.warn(
                '[provider-runtime] subscription_credential_refresh_started',
                {
                    connectionId: params.connectionId,
                    provider,
                    version: latest.credentialVersion,
                    forced: params.force,
                    keepAlive: params.keepAliveAfterMs !== undefined,
                    expiresAt: previousExpiresAt,
                },
            )
            let refreshedCredential: string
            try {
                refreshedCredential = await this.refresher.refresh({
                    provider,
                    credential: latest.credential,
                    signal: this.shutdownController.signal,
                })
            } catch (error) {
                const authFailure = subscriptionAuthenticationFailure(error)
                console.warn(
                    '[provider-runtime] subscription_credential_refresh_failed',
                    {
                        connectionId: params.connectionId,
                        provider,
                        version: latest.credentialVersion,
                        authenticationFailure: Boolean(authFailure),
                        reason:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    },
                )
                if (authFailure) {
                    await this.storage.updateSubscriptionAuthWork({
                        userId: params.userId,
                        connectionId: params.connectionId,
                        leaseToken: claimToken,
                        action: 'invalidate',
                        expectedVersion: latest.credentialVersion,
                    })
                    throw new Error(authFailure, { cause: error })
                }
                throw error
            }

            const committed = await this.commitRefreshedCredential({
                userId: params.userId,
                connectionId: params.connectionId,
                provider,
                leaseToken: claimToken,
                latest,
                refreshedCredential,
                previousRefreshToken,
            })
            console.warn(
                '[provider-runtime] subscription_credential_refresh_succeeded',
                {
                    connectionId: params.connectionId,
                    provider,
                    version: committed.credentialVersion,
                    expiresAt: subscriptionCredentialExpiresAt(
                        provider,
                        committed.credential,
                    ),
                },
            )
            return { credential: committed, refreshed: true }
        } finally {
            if (claimed) {
                await this.storage
                    .releaseSubscriptionRefresh({
                        userId: params.userId,
                        connectionId: params.connectionId,
                        claimToken,
                    })
                    .catch((releaseError) => {
                        console.warn(
                            '[provider-runtime] subscription_credential_refresh_release_failed',
                            {
                                connectionId: params.connectionId,
                                reason:
                                    releaseError instanceof Error
                                        ? releaseError.message
                                        : String(releaseError),
                            },
                        )
                    })
            }
        }
    }

    private async commitRefreshedCredential(params: {
        userId: string
        connectionId: string
        provider: 'claude' | 'codex'
        leaseToken: string
        latest: AiRuntimeConnectionCredential
        refreshedCredential: string
        previousRefreshToken?: string
    }): Promise<AiRuntimeConnectionCredential> {
        if (params.refreshedCredential === params.latest.credential) {
            return params.latest
        }
        const version = await this.storage.updateSubscriptionAuthWork({
            userId: params.userId,
            connectionId: params.connectionId,
            leaseToken: params.leaseToken,
            action: 'commit',
            expectedVersion: params.latest.credentialVersion,
            credential: params.refreshedCredential,
        })
        if (version >= 0) {
            return {
                ...params.latest,
                credential: params.refreshedCredential,
                credentialVersion: version,
            }
        }
        const reloaded = await this.storage.getConnectionCredential(
            params.userId,
            params.connectionId,
        )
        const reloadedRefreshToken = readSubscriptionRefreshToken(
            params.provider,
            reloaded.credential,
        )
        if (
            params.previousRefreshToken &&
            reloadedRefreshToken === params.previousRefreshToken
        ) {
            // Postgres still holds the single-use refresh token we just rotated.
            const retriedVersion =
                await this.storage.updateSubscriptionAuthWork({
                    userId: params.userId,
                    connectionId: params.connectionId,
                    leaseToken: params.leaseToken,
                    action: 'commit',
                    expectedVersion: reloaded.credentialVersion,
                    credential: params.refreshedCredential,
                })
            if (retriedVersion >= 0) {
                return {
                    ...reloaded,
                    credential: params.refreshedCredential,
                    credentialVersion: retriedVersion,
                }
            }
            throw new Error(
                'Refreshed subscription credential conflicted with concurrent credential updates',
            )
        }
        return reloaded
    }

    async acquire(params: {
        userId: string
        connectionId: string
        connectionCredential?: AiRuntimeConnectionCredential
        forValidation?: boolean
        prepare?: (path: string) => Promise<void>
    }): Promise<SubscriptionCredentialLease> {
        this.shutdownController.signal.throwIfAborted()
        const leaseToken = randomUUID()
        const owner = {
            userId: params.userId,
            connectionId: params.connectionId,
            leaseToken,
        }
        const controller = new AbortController()
        this.active.add(controller)
        let watcher: ReturnType<typeof watch> | undefined
        let poll: ReturnType<typeof setInterval> | undefined
        let queue = Promise.resolve()
        let failure: Error | undefined
        const fail = (error: unknown) => {
            if (!failure) {
                console.warn(
                    '[provider-runtime] subscription_credential_owner_failed',
                    {
                        connectionId: params.connectionId,
                    },
                )
            }
            failure ??=
                error instanceof Error ? error : new Error(String(error))
            controller.abort(failure)
        }
        try {
            controller.signal.throwIfAborted()
            let stored =
                params.connectionCredential ??
                (await this.storage.getConnectionCredential(
                    params.userId,
                    params.connectionId,
                ))
            if (
                stored.connection.userId !== params.userId ||
                stored.connection.id !== params.connectionId
            ) {
                throw new Error('Subscription credential account mismatch')
            }
            const provider = stored.connection.provider
            if (
                stored.connection.authMode !== 'subscription' ||
                (provider !== 'codex' &&
                    provider !== 'claude' &&
                    provider !== 'muse')
            ) {
                throw new Error(
                    'Connection does not support managed subscription credentials',
                )
            }
            const fileName =
                provider === 'codex'
                    ? 'auth.json'
                    : provider === 'muse'
                      ? MUSE_AUTH_FILE
                      : '.credentials.json'
            const capture =
                provider === 'codex'
                    ? captureCodexCredential
                    : provider === 'muse'
                      ? captureMuseCredential
                      : captureClaudeCredential
            if (stored.credentialWorkId) {
                // Preserve a rotation left by the old serialized runtime during
                // cutover. The version check elects a writer without a lease.
                const previousPath = this.files.directory(
                    params.userId,
                    params.connectionId,
                    stored.credentialWorkId,
                )
                const recovered = await capture(
                    await this.files.read(previousPath),
                    previousPath,
                )
                await this.storage.updateSubscriptionAuthWork({
                    ...owner,
                    action: 'commit',
                    expectedVersion: stored.credentialVersion,
                    credential: recovered,
                })
                stored = await this.storage.getConnectionCredential(
                    params.userId,
                    params.connectionId,
                )
            }
            let superseded = false
            let rejectedCredential:
                | InvalidSubscriptionCredentialError
                | undefined
            const commit = async (workId: string, path: string) => {
                if (failure) throw failure
                if (superseded) return
                let credential: string
                try {
                    credential = await capture(stored.credential, path)
                } catch (error) {
                    if (error instanceof InvalidSubscriptionCredentialError) {
                        if (!rejectedCredential) {
                            console.warn(
                                '[provider-runtime] subscription_credential_capture_rejected',
                                {
                                    connectionId: params.connectionId,
                                    workId,
                                    provider,
                                    reason: error.message,
                                },
                            )
                        }
                        rejectedCredential ??= error
                        return
                    }
                    throw error
                }
                rejectedCredential = undefined
                if (credential === stored.credential) return
                await this.files.syncNativeCredential(path, fileName)
                await this.files.persist(path, credential)
                const version = await this.storage.updateSubscriptionAuthWork({
                    ...owner,
                    action: 'commit',
                    workId,
                    expectedVersion: stored.credentialVersion,
                    credential,
                })
                if (version < 0) {
                    // Never rebase an old native home's writes onto another run's
                    // credential version. A retry will load a fresh native home.
                    superseded = true
                    console.warn(
                        '[provider-runtime] subscription_credential_superseded',
                        {
                            connectionId: params.connectionId,
                            workId,
                        },
                    )
                    return
                }
                stored = { ...stored, credential, credentialVersion: version }
                console.warn(
                    '[provider-runtime] subscription_credential_persisted',
                    {
                        connectionId: params.connectionId,
                        workId,
                        version,
                    },
                )
            }
            if (
                stored.connection.status !== 'connected' &&
                !params.forValidation
            ) {
                throw new Error(
                    `${provider} connection requires authentication`,
                )
            }
            if (!params.forValidation) {
                const refreshed = await this.refreshConnectionIfNeeded({
                    userId: params.userId,
                    connectionId: params.connectionId,
                    connectionCredential: stored,
                    signal: controller.signal,
                })
                stored = refreshed.credential
            }
            const workId = randomUUID()
            const path = this.files.directory(
                params.userId,
                params.connectionId,
                workId,
            )
            await this.files.prepare(path)
            await params.prepare?.(path)
            await restoreNativeHomeBundle(stored.credential, path)
            await this.files.syncNativeCredential(path, fileName)
            await this.files.persist(path, stored.credential)
            if (failure) throw failure
            controller.signal.throwIfAborted()
            console.warn(
                '[provider-runtime] subscription_credential_work_started',
                {
                    connectionId: params.connectionId,
                    workId,
                    version: stored.credentialVersion,
                },
            )
            let commitQueued = false
            const schedule = () => {
                if (commitQueued) return
                commitQueued = true
                const next = queue.then(() => {
                    commitQueued = false
                    return commit(workId, path)
                })
                queue = next.catch(fail)
            }
            watcher = watch(
                dirname(join(path, fileName)),
                (_event, filename) => {
                    if (
                        filename === null ||
                        filename.toString() === basename(fileName)
                    )
                        schedule()
                },
            )
            watcher.on('error', fail)
            poll = setInterval(schedule, 1_000)
            poll.unref()
            let closed = false
            const flush = async () => {
                schedule()
                await queue
                if (failure) throw failure
            }
            return {
                path,
                connection: stored.connection,
                credential: stored.credential,
                signal: controller.signal,
                flush,
                confirmValidation: async () => {
                    const confirmation = queue.then(async () => {
                        await commit(workId, path)
                        if (rejectedCredential) throw rejectedCredential
                        controller.signal.throwIfAborted()
                        if (superseded) return
                        await this.storage.updateSubscriptionAuthWork({
                            ...owner,
                            action: 'validate',
                            workId,
                            expectedVersion: stored.credentialVersion,
                        })
                    })
                    queue = confirmation.catch((error) => {
                        if (error instanceof InvalidSubscriptionCredentialError)
                            return
                        fail(error)
                    })
                    await confirmation
                },
                requireReauthentication: async () => {
                    await flush()
                    if (superseded) return
                    await this.storage.updateSubscriptionAuthWork({
                        ...owner,
                        action: 'invalidate',
                        workId,
                        expectedVersion: stored.credentialVersion,
                    })
                },
                close: async () => {
                    if (closed) return
                    closed = true
                    watcher?.close()
                    if (poll) clearInterval(poll)
                    try {
                        try {
                            await flush()
                        } finally {
                            await this.files.remove(path)
                        }
                    } finally {
                        this.active.delete(controller)
                    }
                },
            }
        } catch (error) {
            watcher?.close()
            if (poll) clearInterval(poll)
            this.active.delete(controller)
            throw error
        }
    }
}
