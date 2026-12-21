import { Effect } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import { isResponseObject } from '@app/common/utils/response-object'
import type {
    MemexPerformanceStatusResponse,
    MemexPerformanceUpdatePayload,
} from '@app/common/features/self-hosting/performance'
import type {
    MemexUpdateChoice,
    MemexUpdatePreferences,
} from '@app/common/features/self-hosting/releases'
import type {
    InstanceBackupSettings,
    InstanceBackupUpdate,
} from '@app/common/features/self-hosting/backup-settings'
import type {
    InstanceFeatureSettings,
    InstanceFeatureUpdate,
    InstanceMemexServices,
    InstanceSearchBackfill,
} from '@app/common/features/self-hosting/feature-settings'
import type {
    InstanceStorageSettings,
    InstanceStorageUpdate,
} from '@app/common/features/self-hosting/storage-settings'

import {
    MEMEX_PRICES_FUNCTION,
    parseMemexPrices,
    type MemexPrices,
} from '@app/common/features/memex-services/prices'
import { resolveMemexApiUrl } from '@app/common/features/self-hosting/endpoints'
import { AdminUpdateRequestError } from '../admin-update-error'
import type {
    AdminStatus,
    AdminUpdateCredentials,
    AdminUpdatePrompt,
    AdminUpdateServiceInterface,
    InstanceBackupsResponse,
    InstanceSetupFeatures,
    InstanceSetupState,
} from './types'

export class AdminUpdateService implements AdminUpdateServiceInterface {
    private async request<T>(
        pathname: string,
        { publicOrigin, accessToken }: AdminUpdateCredentials,
        init?: RequestInit,
    ): Promise<T> {
        const response = await fetch(`${publicOrigin}${pathname}`, {
            ...init,
            headers: {
                accept: 'application/json',
                Authorization: `Bearer ${accessToken}`,
                ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
                ...init?.headers,
            },
        })
        if (!response.ok) {
            const body: unknown = await response.json().catch(() => null)
            throw new AdminUpdateRequestError(
                isResponseObject(body) && typeof body.message === 'string'
                    ? body.message
                    : `The server returned HTTP ${response.status}`,
                response.status,
            )
        }
        const body: unknown = await response.json()
        if (!isResponseObject(body)) {
            throw new Error('The server did not return a JSON object')
        }
        return body as T
    }

    check(auth: AdminUpdateCredentials): Promise<AdminUpdatePrompt> {
        return this.request('/api/admin/updates/check', auth, {
            method: 'POST',
        })
    }

    saveChoice({
        choice,
        ...auth
    }: AdminUpdateCredentials & {
        choice: MemexUpdateChoice
    }): Promise<MemexUpdatePreferences> {
        return this.request('/api/admin/updates/preferences', auth, {
            method: 'PUT',
            body: JSON.stringify(choice),
        })
    }

    requestUpdate(
        auth: AdminUpdateCredentials,
    ): Promise<Pick<AdminUpdatePrompt, 'state' | 'release'>> {
        return this.request('/api/admin/updates/request', auth, {
            method: 'POST',
        })
    }

    getPerformance({
        signal,
        ...auth
    }: AdminUpdateCredentials & {
        signal?: AbortSignal
    }): Promise<MemexPerformanceStatusResponse> {
        return this.request('/api/admin/performance', auth, {
            cache: 'no-store',
            ...(signal ? { signal } : {}),
        })
    }

    savePerformance({
        payload,
        ...auth
    }: AdminUpdateCredentials & {
        payload: MemexPerformanceUpdatePayload
    }): Promise<MemexPerformanceStatusResponse> {
        return this.request('/api/admin/performance', auth, {
            method: 'PUT',
            body: JSON.stringify(payload),
        })
    }

    getStorage({
        signal,
        ...auth
    }: AdminUpdateCredentials & {
        signal: AbortSignal
    }): Promise<InstanceStorageSettings> {
        return this.request('/api/admin/storage', auth, {
            cache: 'no-store',
            signal,
        })
    }

    saveStorage({
        payload,
        ...auth
    }: AdminUpdateCredentials & {
        payload: InstanceStorageUpdate
    }): Promise<InstanceStorageSettings> {
        return this.request('/api/admin/storage', auth, {
            method: 'PUT',
            body: JSON.stringify(payload),
        })
    }

    getBackups({
        signal,
        ...auth
    }: AdminUpdateCredentials & {
        signal: AbortSignal
    }): Promise<InstanceBackupsResponse> {
        return this.request('/api/admin/backups', auth, {
            cache: 'no-store',
            signal,
        })
    }

    saveBackups({
        payload,
        ...auth
    }: AdminUpdateCredentials & {
        payload: InstanceBackupUpdate
    }): Promise<InstanceBackupSettings> {
        return this.request('/api/admin/backups', auth, {
            method: 'PUT',
            body: JSON.stringify(payload),
        })
    }

    getFeatures({
        signal,
        ...auth
    }: AdminUpdateCredentials & {
        signal: AbortSignal
    }): Promise<InstanceFeatureSettings> {
        return this.request('/api/admin/features', auth, {
            cache: 'no-store',
            signal,
        })
    }

    saveFeature({
        payload,
        ...auth
    }: AdminUpdateCredentials & {
        payload: InstanceFeatureUpdate
    }): Promise<InstanceFeatureSettings> {
        return this.request('/api/admin/features', auth, {
            method: 'PUT',
            body: JSON.stringify(payload),
        })
    }

    getSearchBackfill({
        signal,
        ...auth
    }: AdminUpdateCredentials & {
        signal: AbortSignal
    }): Promise<InstanceSearchBackfill> {
        return this.request('/api/admin/search-backfill', auth, {
            cache: 'no-store',
            signal,
        })
    }

    /** Queues every item without embeddings; starts indexing immediately unless an OpenRouter key change awaits a restart. */
    queueSearchBackfill(
        auth: AdminUpdateCredentials,
    ): Promise<InstanceSearchBackfill> {
        return this.request('/api/admin/search-backfill', auth, {
            method: 'POST',
        })
    }

    /** The memex.garden account that pays for this instance. */
    getMemexServices({
        signal,
        ...auth
    }: AdminUpdateCredentials & {
        signal: AbortSignal
    }): Promise<InstanceMemexServices> {
        return this.request('/api/admin/memex-services', auth, {
            cache: 'no-store',
            signal,
        })
    }

    /** What memex.garden charges, as the server reads it from memex.garden; it needs no sign-in. */
    getPrices({
        publicOrigin,
        signal,
    }: {
        publicOrigin: string
        signal: AbortSignal
    }): Effect.Effect<MemexPrices, unknown> {
        return Effect.gen(function* () {
            const response = yield* Effect.tryPromise({
                try: (effectSignal) =>
                    fetch(
                        resolveMemexApiUrl(publicOrigin, MEMEX_PRICES_FUNCTION),
                        {
                            headers: { accept: 'application/json' },
                            signal: combineSignals(signal, effectSignal),
                        },
                    ),
                catch: (error) => error,
            })
            if (!response.ok) {
                const body: unknown = yield* Effect.tryPromise({
                    try: () => response.json(),
                    catch: () => null,
                }).pipe(Effect.catch(() => Effect.succeed(null)))
                return yield* Effect.fail(
                    new AdminUpdateRequestError(
                        isResponseObject(body) &&
                            typeof body.message === 'string'
                            ? body.message
                            : `The server could not read the prices of memex.garden (HTTP ${response.status})`,
                        response.status,
                    ),
                )
            }
            const json: unknown = yield* Effect.tryPromise({
                try: () => response.json(),
                catch: (error) => error,
            })
            return yield* Effect.try({
                try: () => parseMemexPrices(json),
                catch: (error) => error,
            })
        })
    }

    /** Starts a connection; an admin approves it at the link. */
    requestMemexServices(
        auth: AdminUpdateCredentials,
    ): Promise<{ connectUrl: string }> {
        return this.request('/api/admin/memex-services', auth, {
            method: 'POST',
        })
    }

    /** Saves the requested connection if it has been approved. */
    confirmMemexServices({
        signal,
        ...auth
    }: AdminUpdateCredentials & {
        signal: AbortSignal
    }): Promise<InstanceMemexServices> {
        return this.request('/api/admin/memex-services', auth, {
            method: 'PUT',
            signal,
        })
    }

    /** Saves an account API key once memex.garden accepts it. */
    saveMemexServicesApiKey({
        apiKey,
        ...auth
    }: AdminUpdateCredentials & {
        apiKey: string
    }): Promise<InstanceMemexServices> {
        return this.request('/api/admin/memex-services/api-key', auth, {
            method: 'PUT',
            body: JSON.stringify({ apiKey }),
        })
    }

    disconnectMemexServices(
        auth: AdminUpdateCredentials,
    ): Promise<InstanceMemexServices> {
        return this.request('/api/admin/memex-services', auth, {
            method: 'DELETE',
        })
    }

    /** Restarts every service of the instance, so saved settings take effect. */
    restart(auth: AdminUpdateCredentials): Promise<{ restarting: boolean }> {
        return this.request('/api/admin/restart', auth, { method: 'POST' })
    }

    /** Whether the instance still needs its admin account or its first-run features; it needs no session. */
    async setupState({
        publicOrigin,
        signal,
    }: {
        publicOrigin: string
        signal?: AbortSignal
    }): Promise<InstanceSetupState> {
        const response = await fetch(`${publicOrigin}/api/setup/state`, {
            cache: 'no-store',
            headers: { accept: 'application/json' },
            signal,
        })
        const body: unknown = await response.json().catch(() => null)
        if (!response.ok || !isResponseObject(body)) {
            throw new AdminUpdateRequestError(
                isResponseObject(body) && typeof body.message === 'string'
                    ? body.message
                    : `The server returned HTTP ${response.status}`,
                response.status,
            )
        }
        return body as InstanceSetupState
    }

    /** Creates the first admin account; it needs no session and works only once. */
    async createSetupAdmin({
        publicOrigin,
        email,
        password,
    }: {
        publicOrigin: string
        email: string
        password: string
    }): Promise<void> {
        const response = await fetch(`${publicOrigin}/api/setup/admin`, {
            method: 'POST',
            headers: {
                accept: 'application/json',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ email, password }),
        })
        if (!response.ok) {
            const body: unknown = await response.json().catch(() => null)
            throw new AdminUpdateRequestError(
                isResponseObject(body) && typeof body.message === 'string'
                    ? body.message
                    : `The server returned HTTP ${response.status}`,
                response.status,
            )
        }
    }

    startSetupProviderVerification({
        input,
        signal,
        ...auth
    }: AdminUpdateCredentials & {
        input: { provider: string; clientId: string; clientSecret: string }
        signal: AbortSignal
    }): Promise<{ id: string; url: string }> {
        return this.request('/api/setup/provider-verification', auth, {
            method: 'POST',
            body: JSON.stringify(input),
            signal,
        })
    }

    setupProviderVerificationStatus({
        id,
        signal,
        ...auth
    }: AdminUpdateCredentials & {
        id: string
        signal: AbortSignal
    }): Promise<{ status: 'pending' | 'checking' | 'verified' | 'failed' }> {
        return this.request(
            `/api/setup/provider-verification?id=${encodeURIComponent(id)}`,
            auth,
            { cache: 'no-store', signal },
        )
    }

    saveSetupFeatures({
        features,
        ...auth
    }: AdminUpdateCredentials & {
        features: InstanceSetupFeatures
    }): Promise<{ restarting: boolean }> {
        return this.request('/api/setup/features', auth, {
            method: 'POST',
            body: JSON.stringify(features),
        })
    }

    /** The admin status, or null when the session is not an instance admin. */
    async status({
        signal,
        ...auth
    }: AdminUpdateCredentials & {
        signal?: AbortSignal
    }): Promise<AdminStatus | null> {
        try {
            return await this.request<AdminStatus>(
                '/api/admin/status',
                auth,
                signal ? { signal } : {},
            )
        } catch (error) {
            if (
                error instanceof AdminUpdateRequestError &&
                (error.statusCode === 401 || error.statusCode === 403)
            ) {
                return null
            }
            throw error
        }
    }

    /** The version the server runs; it needs no session. */
    async serverVersion(publicOrigin: string): Promise<string> {
        const response = await fetch(`${publicOrigin}/version`, {
            cache: 'no-store',
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(10_000),
        })
        if (!response.ok) {
            throw new AdminUpdateRequestError(
                `The server returned HTTP ${response.status}`,
                response.status,
            )
        }
        const body = (await response.json()) as { serverVersion?: unknown }
        if (typeof body.serverVersion !== 'string') {
            throw new Error('The server did not report its version')
        }
        return body.serverVersion
    }
}
