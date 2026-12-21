import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import type {
    AiExecution,
    AiExecutionEvent,
    AiExecutionStartRequest,
    AiRuntimeConnection,
    AiRuntimeModel,
    AiRuntimeTaskKind,
    AiRuntimeTaskSelection,
} from '@app/common/features/ai-runtime'
import { isProviderRuntimeEnabled } from '@/setup/api-url'
import { isEmulator } from '@/utils/env'
import { resolveMemexApiUrl } from '@app/common/features/self-hosting/endpoints'
import { sleep } from '@/utils/sleep'
import type {
    AiRuntimeApprovalDecisionInput,
    AiRuntimeClientOptions,
    AiRuntimeServiceInterface,
    AiRuntimeSubscriptionCeremony,
    AiRuntimeTaskPreference,
    CreateAiRuntimeApiKeyConnectionInput,
    StartAiRuntimeSubscriptionInput,
    UpdateAiRuntimeTaskPreferenceInput,
} from './types'

const DEFAULT_LOCAL_PROVIDER_RUNTIME_URL = 'http://127.0.0.1:18084'

export class AiRuntimeConfigurationError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'AiRuntimeConfigurationError'
    }
}

export interface AiRuntimeClientDeps {
    baseUrl?: string
    getAccessToken: () => Promise<string | undefined>
    refreshAccessToken?: () => Promise<string | undefined>
    fetch?: typeof fetch
}

function normalizeBaseUrl(baseUrl: string): string {
    return baseUrl.replace(/\/+$/, '')
}

function getAuthHeaders(
    accessToken: string | undefined,
): Record<string, string> {
    if (!accessToken) {
        throw new Error(
            'Provider runtime requests require an authenticated session',
        )
    }

    return { Authorization: `Bearer ${accessToken}` }
}

async function assertOk(response: Response): Promise<void> {
    if (response.ok) return

    let body = ''
    try {
        body = await response.text()
    } catch {
        // Keep the transport error useful when the response body is unreadable.
    }

    // The runtime answers errors as { error, code }; keep its message and code.
    let parsed: { error?: unknown; code?: unknown } | null = null
    try {
        parsed = JSON.parse(body) as { error?: unknown; code?: unknown }
    } catch {
        // Not JSON: the raw body goes into the message below.
    }
    const error: Error & { errorCode?: string } = new Error(
        typeof parsed?.error === 'string' && parsed.error.trim()
            ? parsed.error
            : `Provider runtime returned ${response.status}${
                  body.trim() ? `: ${body.trim()}` : ''
              }`,
    )
    if (typeof parsed?.code === 'string') {
        // An unusable provider connection needs the user to reconnect it.
        error.errorCode =
            parsed.code === 'connection_unavailable'
                ? 'authentication_required'
                : parsed.code
    }
    throw error
}

async function* readNdjsonStream<T>(
    response: Response,
): AsyncGenerator<T, void, void> {
    if (!response.body) return

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let shouldCancel = false

    try {
        while (true) {
            shouldCancel = false
            const { done, value } = await reader.read()
            if (done) break
            shouldCancel = true

            buffer += decoder.decode(value, { stream: true })
            const lines = buffer.split('\n')
            buffer = lines.pop() ?? ''

            for (const line of lines) {
                const trimmed = line.trim()
                if (trimmed) yield JSON.parse(trimmed) as T
            }
        }

        const trailing = buffer.trim()
        if (trailing) yield JSON.parse(trailing) as T
    } finally {
        try {
            if (shouldCancel) await reader.cancel()
        } finally {
            reader.releaseLock()
        }
    }
}

export class AiRuntimeClient implements AiRuntimeServiceInterface {
    private readonly baseUrl?: string
    private readonly fetchImpl: typeof fetch

    constructor(private readonly deps: AiRuntimeClientDeps) {
        this.baseUrl = deps.baseUrl?.trim()
            ? normalizeBaseUrl(deps.baseUrl)
            : undefined
        this.fetchImpl = deps.fetch ?? globalThis.fetch.bind(globalThis)
    }

    private async fetchAuthorized(
        input: RequestInfo | URL,
        init: RequestInit,
    ): Promise<Response> {
        const request = (accessToken: string | undefined) =>
            this.fetchImpl(input, {
                ...init,
                headers: {
                    ...init.headers,
                    ...getAuthHeaders(accessToken),
                },
            })

        const response = await request(await this.deps.getAccessToken())
        if (response.status !== 401 || !this.deps.refreshAccessToken) {
            return response
        }

        return request(await this.deps.refreshAccessToken())
    }

    private async jsonRequest<T>(path: string, init: RequestInit): Promise<T> {
        const response = await this.fetchAuthorized(
            `${this.getBaseUrl()}${path}`,
            init,
        )
        await assertOk(response)
        return (await response.json()) as T
    }

    private getBaseUrl(): string {
        if (!isProviderRuntimeEnabled()) {
            throw new AiRuntimeConfigurationError(
                'Provider runtime is disabled',
            )
        }
        if (!this.baseUrl) {
            throw new AiRuntimeConfigurationError(
                'Missing Memex provider runtime endpoint',
            )
        }
        return this.baseUrl
    }

    async listConnections(
        options: AiRuntimeClientOptions = {},
    ): Promise<AiRuntimeConnection[]> {
        if (!isProviderRuntimeEnabled()) {
            return []
        }
        const body = await this.jsonRequest<{
            connections?: AiRuntimeConnection[]
        }>('/connections', { method: 'GET', signal: options.signal })
        return body.connections ?? []
    }

    async listConnectionModels(
        connectionId: string,
        options: AiRuntimeClientOptions = {},
    ): Promise<AiRuntimeModel[]> {
        if (!isProviderRuntimeEnabled()) {
            return []
        }
        const deadline = Date.now() + 45_000
        const timeout = AbortSignal.timeout(45_000)
        const signal = options.signal
            ? combineSignals(options.signal, timeout)
            : timeout
        for (;;) {
            signal.throwIfAborted()
            const response = await this.fetchAuthorized(
                `${this.getBaseUrl()}/connections/${encodeURIComponent(connectionId)}/models`,
                { method: 'GET', signal },
            )
            if (response.status === 503) {
                const body = await response
                    .clone()
                    .json()
                    .catch(() => null)
                if (body?.code === 'model_catalog_refreshing') {
                    const seconds = Number(
                        response.headers.get('Retry-After') ?? 30,
                    )
                    const retryAt = Math.min(
                        deadline,
                        Date.now() +
                            (Number.isFinite(seconds) && seconds > 0
                                ? seconds
                                : 30) *
                                1000,
                    )
                    while (Date.now() < retryAt) {
                        signal.throwIfAborted()
                        await sleep(Math.min(250, retryAt - Date.now()))
                    }
                    continue
                }
            }
            await assertOk(response)
            const body = (await response.json()) as {
                models?: AiRuntimeModel[]
            }
            return body.models ?? []
        }
    }

    /** Rediscovers the connection's models from its provider and stores them. */
    async refreshConnectionModels(
        connectionId: string,
        options: AiRuntimeClientOptions = {},
    ): Promise<AiRuntimeModel[]> {
        const body = await this.jsonRequest<{ models?: AiRuntimeModel[] }>(
            `/connections/${encodeURIComponent(connectionId)}/models/refresh`,
            { method: 'POST', signal: options.signal },
        )
        return body.models ?? []
    }

    async createApiKeyConnection(
        input: CreateAiRuntimeApiKeyConnectionInput,
        options: AiRuntimeClientOptions = {},
    ): Promise<AiRuntimeConnection> {
        const body = await this.jsonRequest<{
            connection: AiRuntimeConnection
        }>('/connections/api-key', {
            method: 'POST',
            signal: options.signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
        })
        return body.connection
    }

    async startSubscription(
        input: StartAiRuntimeSubscriptionInput,
        options: AiRuntimeClientOptions = {},
    ): Promise<AiRuntimeSubscriptionCeremony> {
        const body = await this.jsonRequest<{
            ceremony: AiRuntimeSubscriptionCeremony
        }>('/connections/subscription/start', {
            method: 'POST',
            signal: options.signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
        })
        return body.ceremony
    }

    async getSubscription(
        ceremonyId: string,
        options: AiRuntimeClientOptions = {},
    ): Promise<AiRuntimeSubscriptionCeremony> {
        const body = await this.jsonRequest<{
            ceremony: AiRuntimeSubscriptionCeremony
        }>(`/connections/subscription/${encodeURIComponent(ceremonyId)}`, {
            method: 'GET',
            signal: options.signal,
            headers: { Accept: 'application/json' },
        })
        return body.ceremony
    }

    async streamSubscription(
        ceremonyId: string,
        options: AiRuntimeClientOptions = {},
    ): Promise<AsyncIterable<AiRuntimeSubscriptionCeremony>> {
        const response = await this.fetchAuthorized(
            `${this.getBaseUrl()}/connections/subscription/${encodeURIComponent(
                ceremonyId,
            )}`,
            {
                method: 'GET',
                signal: options.signal,
                headers: { Accept: 'application/x-ndjson' },
            },
        )
        await assertOk(response)
        return readNdjsonStream<AiRuntimeSubscriptionCeremony>(response)
    }

    async submitSubscriptionCode(
        ceremonyId: string,
        code: string,
        options: AiRuntimeClientOptions = {},
    ): Promise<void> {
        await this.jsonRequest(
            `/connections/subscription/${encodeURIComponent(ceremonyId)}/code`,
            {
                method: 'POST',
                signal: options.signal,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code }),
            },
        )
    }

    async cancelSubscription(ceremonyId: string): Promise<void> {
        const response = await this.fetchAuthorized(
            `${this.getBaseUrl()}/connections/subscription/${encodeURIComponent(
                ceremonyId,
            )}/cancel`,
            { method: 'POST' },
        )
        await assertOk(response)
    }

    async validateConnection(
        connectionId: string,
    ): Promise<AiRuntimeConnection> {
        const body = await this.jsonRequest<{
            connection: AiRuntimeConnection
        }>(`/connections/${encodeURIComponent(connectionId)}/validate`, {
            method: 'POST',
        })
        return body.connection
    }

    async deleteConnection(connectionId: string): Promise<void> {
        const response = await this.fetchAuthorized(
            `${this.getBaseUrl()}/connections/${encodeURIComponent(connectionId)}`,
            { method: 'DELETE' },
        )
        await assertOk(response)
    }

    async resolveTaskSelection(
        taskKind: AiRuntimeTaskKind,
        selection: { connectionId?: string; modelId?: string } = {},
    ): Promise<AiRuntimeTaskSelection> {
        const query = new URLSearchParams()
        if (selection.connectionId)
            query.set('connectionId', selection.connectionId)
        if (selection.modelId) query.set('modelId', selection.modelId)
        const body = await this.jsonRequest<{
            selection: AiRuntimeTaskSelection
        }>(
            `/preferences/${encodeURIComponent(taskKind)}/selection?${query.toString()}`,
            { method: 'GET' },
        )
        return body.selection
    }

    async getTaskPreference(
        taskKind: AiRuntimeTaskKind,
    ): Promise<AiRuntimeTaskPreference | null> {
        if (!isProviderRuntimeEnabled()) {
            return null
        }
        const body = await this.jsonRequest<{
            preference?: AiRuntimeTaskPreference | null
        }>(`/preferences/${encodeURIComponent(taskKind)}`, { method: 'GET' })
        return body.preference ?? null
    }

    async updateTaskPreference(
        taskKind: AiRuntimeTaskKind,
        input: UpdateAiRuntimeTaskPreferenceInput,
    ): Promise<AiRuntimeTaskPreference> {
        const body = await this.jsonRequest<{
            preference: AiRuntimeTaskPreference
        }>(`/preferences/${encodeURIComponent(taskKind)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
        })
        return body.preference
    }

    async startExecution(
        request: AiExecutionStartRequest,
        options: AiRuntimeClientOptions = {},
    ): Promise<AiExecution> {
        const body = await this.jsonRequest<{ execution: AiExecution }>(
            '/executions',
            {
                method: 'POST',
                signal: options.signal,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(request),
            },
        )
        return body.execution
    }

    async getExecution(
        executionId: string,
        options: AiRuntimeClientOptions = {},
    ): Promise<AiExecution> {
        const body = await this.jsonRequest<{ execution: AiExecution }>(
            `/executions/${encodeURIComponent(executionId)}`,
            { method: 'GET', signal: options.signal },
        )
        return body.execution
    }

    async streamExecution(
        executionId: string,
        options: AiRuntimeClientOptions & { after?: number } = {},
    ): Promise<AsyncIterable<AiExecutionEvent>> {
        const url = new URL(
            `${this.getBaseUrl()}/executions/${encodeURIComponent(
                executionId,
            )}/stream`,
        )
        if (typeof options.after === 'number') {
            url.searchParams.set('after', String(options.after))
        }

        const response = await this.fetchAuthorized(url, {
            method: 'GET',
            signal: options.signal,
            headers: { Accept: 'application/x-ndjson' },
        })
        await assertOk(response)
        return readNdjsonStream<AiExecutionEvent>(response)
    }

    async decideApproval(
        executionId: string,
        approvalId: string,
        input: AiRuntimeApprovalDecisionInput,
    ): Promise<void> {
        const response = await this.fetchAuthorized(
            `${this.getBaseUrl()}/executions/${encodeURIComponent(
                executionId,
            )}/approvals/${encodeURIComponent(approvalId)}/decision`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(input),
            },
        )
        await assertOk(response)
    }

    async cancelExecution(executionId: string): Promise<void> {
        const response = await this.fetchAuthorized(
            `${this.getBaseUrl()}/executions/${encodeURIComponent(
                executionId,
            )}/cancel`,
            { method: 'POST' },
        )
        await assertOk(response)
    }

    async steerExecution(executionId: string, text: string): Promise<void> {
        const response = await this.fetchAuthorized(
            `${this.getBaseUrl()}/executions/${encodeURIComponent(
                executionId,
            )}/steer`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text }),
            },
        )
        await assertOk(response)
    }
}

export function createAiRuntimeClient(params: {
    getAccessToken: () => Promise<string | undefined>
    refreshAccessToken?: () => Promise<string | undefined>
    fetch?: typeof fetch
    baseUrl?: string
    runtimeConfig: import('@app/common/services/runtime-config').RuntimeConfig
}): AiRuntimeClient {
    const configuredBaseUrl =
        params.baseUrl ??
        resolveMemexApiUrl(params.runtimeConfig.publicOrigin, 'provider')
    const baseUrl =
        configuredBaseUrl?.trim() ||
        (isEmulator(params.runtimeConfig)
            ? DEFAULT_LOCAL_PROVIDER_RUNTIME_URL
            : undefined)

    return new AiRuntimeClient({
        baseUrl: baseUrl?.trim() || undefined,
        getAccessToken: params.getAccessToken,
        refreshAccessToken: params.refreshAccessToken,
        fetch: params.fetch,
    })
}

export type {
    AiRuntimeApprovalDecisionInput,
    AiRuntimeClientOptions,
    AiRuntimeServiceInterface,
    AiRuntimeSubscriptionCeremony,
    AiRuntimeSubscriptionCeremonyStatus,
    AiRuntimeTaskPreference,
    CreateAiRuntimeApiKeyConnectionInput,
    StartAiRuntimeSubscriptionInput,
    UpdateAiRuntimeTaskPreferenceInput,
} from './types'
