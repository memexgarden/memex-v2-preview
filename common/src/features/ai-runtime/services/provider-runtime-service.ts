import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import type {
    AiExecution,
    AiExecutionEvent,
    AiExecutionStartRequest,
    AiRuntimeTaskKind,
    AiRuntimeTaskPreference,
    AiRuntimeTaskSelection,
} from '../executions'
import { AiConnectionUnavailableError } from '../errors'
import type {
    AiRuntimeConnection,
    AiRuntimeModel,
    AiRuntimeProvider,
} from '../providers'

const SUMMARY_ADMISSION_TIMEOUT_MS = 120_000

async function waitForAdmissionRetry(delayMs: number, signal: AbortSignal) {
    signal.throwIfAborted()
    await new Promise<void>((resolve, reject) => {
        const abort = () => {
            clearTimeout(timer)
            signal.removeEventListener('abort', abort)
            reject(signal.reason)
        }
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', abort)
            resolve()
        }, delayMs)
        signal.addEventListener('abort', abort, { once: true })
        if (signal.aborted) abort()
    })
}

export interface OpenRouterBillingCredential {
    ciphertext: string
    iv: string
    keyHint: string
}

type ApiKeyConnectionRequest = {
    userId: string
    apiKey: string
} & (
    | { provider: 'openrouter'; billingCredential: OpenRouterBillingCredential }
    | {
          provider: Exclude<AiRuntimeProvider, 'openrouter'>
          billingCredential?: never
      }
)

export interface ProviderRuntimeServiceInterface {
    resolveTaskSelectionForUser(params: {
        userId: string
        userJwt?: string
        taskKind: AiRuntimeTaskKind
        connectionId?: string
        modelId?: string
    }): Promise<AiRuntimeTaskSelection>
    listConnectionsForUser(params: {
        userId: string
        userJwt?: string
    }): Promise<AiRuntimeConnection[]>
    createApiKeyConnectionForUser(
        params: ApiKeyConnectionRequest,
    ): Promise<AiRuntimeConnection>
    revokeConnectionForUser(params: {
        userId: string
        connectionId: string
    }): Promise<void>
    listConnectionModelsForUser?(params: {
        userId: string
        userJwt?: string
        connectionId: string
        signal?: AbortSignal
    }): Promise<AiRuntimeModel[]>
    executeTaskForUser(params: {
        userId: string
        userJwt?: string
        request: AiExecutionStartRequest
        signal?: AbortSignal
    }): Promise<AsyncIterable<AiExecutionEvent>>
    replayExecutionForUser(params: {
        userId: string
        userJwt?: string
        executionId: string
        afterSequence: number
        signal?: AbortSignal
    }): Promise<AsyncIterable<AiExecutionEvent>>
    cancelExecutionForUser(params: {
        userId: string
        userJwt?: string
        executionId: string
    }): Promise<void>
    steerExecutionForUser(params: {
        userId: string
        userJwt?: string
        executionId: string
        text: string
    }): Promise<void>
    getExecutionForUser(params: {
        userId: string
        userJwt?: string
        executionId: string
    }): Promise<AiExecution | null>
    startExecutionForUser(params: {
        userId: string
        userJwt?: string
        request: AiExecutionStartRequest
    }): Promise<AiExecution>
    getTaskPreferenceForUser(params: {
        userId: string
        userJwt?: string
        taskKind: AiRuntimeTaskKind
    }): Promise<AiRuntimeTaskPreference | null>
    updateTaskPreferenceForUser(params: {
        userId: string
        userJwt?: string
        taskKind: AiRuntimeTaskKind
        connectionId: string | null
        modelId?: string | null
        betaEnabled: boolean
    }): Promise<AiRuntimeTaskPreference>
}

export function requireProviderRuntimeService(services: {
    providerRuntime?: ProviderRuntimeServiceInterface
}): ProviderRuntimeServiceInterface {
    if (!services.providerRuntime) {
        throw new Error('Provider runtime service is not configured')
    }
    return services.providerRuntime
}

function normalizeServiceUrl(serviceUrl: string): string {
    return serviceUrl.replace(/\/+$/g, '')
}

async function assertOk(response: Response): Promise<void> {
    if (response.ok) return
    const body = await response.text().catch(() => '')
    const message = `Provider runtime returned ${response.status}${
        body.trim() ? `: ${body.trim()}` : ''
    }`
    const parsed = parseConnectionUnavailableBody(body)
    if (parsed) {
        throw new AiConnectionUnavailableError(
            parsed.error ?? message,
            parsed.provider,
            parsed.connectionId,
        )
    }
    throw new Error(message)
}

function parseConnectionUnavailableBody(
    body: string,
): { error?: string; provider: string; connectionId?: string } | null {
    let value: unknown
    try {
        value = JSON.parse(body)
    } catch {
        // Not JSON: a plain error body, handled by the caller.
        return null
    }
    if (
        !value ||
        typeof value !== 'object' ||
        !('code' in value) ||
        value.code !== 'connection_unavailable' ||
        !('provider' in value) ||
        typeof value.provider !== 'string'
    ) {
        return null
    }
    return {
        provider: value.provider,
        error:
            'error' in value && typeof value.error === 'string'
                ? value.error
                : undefined,
        connectionId:
            'connectionId' in value && typeof value.connectionId === 'string'
                ? value.connectionId
                : undefined,
    }
}

async function* readNdjsonStream<T>(
    response: Response,
): AsyncGenerator<T, void, void> {
    if (!response.body) return
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const lines = buffer.split('\n')
            buffer = lines.pop() ?? ''
            for (const line of lines) {
                const trimmed = line.trim()
                if (trimmed) yield JSON.parse(trimmed) as T
            }
        }
        buffer += decoder.decode()
        if (buffer.trim()) yield JSON.parse(buffer.trim()) as T
    } finally {
        try {
            await reader.cancel()
        } finally {
            reader.releaseLock()
        }
    }
}

export class ProviderRuntimeService implements ProviderRuntimeServiceInterface {
    constructor(
        private readonly config: {
            serviceUrl?: string
            internalToken?: string
            fetch?: typeof fetch
        },
    ) {}

    private getServiceUrl(): string {
        const serviceUrl = this.config.serviceUrl?.trim()
        if (!serviceUrl) {
            throw new Error('Provider runtime service URL is not configured')
        }
        return normalizeServiceUrl(serviceUrl)
    }

    private getHeaders(params: {
        userId: string
        userJwt?: string
    }): Record<string, string> {
        const internalToken = this.config.internalToken?.trim()
        if (!internalToken) {
            throw new Error('Provider runtime internal token is not configured')
        }
        return {
            'Content-Type': 'application/json',
            'x-provider-runtime-token': internalToken,
            'x-memex-user-id': params.userId,
            ...(params.userJwt?.trim()
                ? { 'x-memex-user-jwt': params.userJwt.trim() }
                : {}),
        }
    }

    async listConnectionsForUser(params: {
        userId: string
        userJwt?: string
    }): Promise<AiRuntimeConnection[]> {
        const response = await (this.config.fetch ?? fetch)(
            `${this.getServiceUrl()}/connections`,
            { method: 'GET', headers: this.getHeaders(params) },
        )
        await assertOk(response)
        const body = (await response.json()) as {
            connections?: AiRuntimeConnection[]
        }
        return body.connections ?? []
    }

    async createApiKeyConnectionForUser(
        params: ApiKeyConnectionRequest,
    ): Promise<AiRuntimeConnection> {
        const response = await (this.config.fetch ?? fetch)(
            `${this.getServiceUrl()}/connections/api-key`,
            {
                method: 'POST',
                redirect: 'error',
                headers: this.getHeaders(params),
                body: JSON.stringify({
                    provider: params.provider,
                    apiKey: params.apiKey,
                    billingCredential: params.billingCredential,
                }),
            },
        )
        await assertOk(response)
        const body = (await response.json()) as {
            connection: AiRuntimeConnection
        }
        return body.connection
    }

    async revokeConnectionForUser(params: {
        userId: string
        connectionId: string
    }): Promise<void> {
        const response = await (this.config.fetch ?? fetch)(
            `${this.getServiceUrl()}/connections/${encodeURIComponent(
                params.connectionId,
            )}`,
            { method: 'DELETE', headers: this.getHeaders(params) },
        )
        await assertOk(response)
    }

    async listConnectionModelsForUser(params: {
        userId: string
        userJwt?: string
        connectionId: string
        signal?: AbortSignal
    }): Promise<AiRuntimeModel[]> {
        const response = await (this.config.fetch ?? fetch)(
            `${this.getServiceUrl()}/connections/${encodeURIComponent(
                params.connectionId,
            )}/models`,
            {
                method: 'GET',
                headers: this.getHeaders(params),
                signal: params.signal,
            },
        )
        await assertOk(response)
        const body = (await response.json()) as { models?: AiRuntimeModel[] }
        return body.models ?? []
    }

    async executeTaskForUser(params: {
        userId: string
        userJwt?: string
        request: AiExecutionStartRequest
        signal?: AbortSignal
    }): Promise<AsyncIterable<AiExecutionEvent>> {
        if (params.request.userId !== params.userId) {
            throw new Error(
                'Provider runtime request user does not match the authenticated user',
            )
        }
        const fetchImpl = this.config.fetch ?? fetch
        const summary = params.request.taskKind === 'content_summary'
        const admissionTimeout = summary
            ? AbortSignal.timeout(SUMMARY_ADMISSION_TIMEOUT_MS)
            : undefined
        const admissionSignal = admissionTimeout
            ? params.signal
                ? combineSignals(params.signal, admissionTimeout)
                : admissionTimeout
            : params.signal
        const admissionStartedAt = Date.now()
        let waitedForCapacity = false
        let response: Response
        while (true) {
            response = await fetchImpl(`${this.getServiceUrl()}/executions`, {
                method: 'POST',
                headers: this.getHeaders(params),
                body: JSON.stringify(params.request),
                signal: admissionSignal,
            })
            if (!summary || response.status !== 429) break
            const error = (await response
                .clone()
                .json()
                .catch(() => null)) as {
                code?: string
            } | null
            if (error?.code !== 'execution_capacity_full') break
            // Admission was refused before any execution record was created.
            // Retry the same request, not the provider execution or credentials.
            await response.body?.cancel()
            if (!waitedForCapacity) {
                console.warn('[provider-runtime] summary_capacity_wait', {
                    executionId: params.request.executionId,
                })
                waitedForCapacity = true
            }
            const retryAfterSeconds = Number(
                response.headers.get('Retry-After'),
            )
            const delayMs =
                (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
                    ? Math.min(retryAfterSeconds, 30) * 1000
                    : 5000) +
                Math.random() * 1000
            await waitForAdmissionRetry(delayMs, admissionSignal!)
        }
        await assertOk(response)
        if (waitedForCapacity) {
            console.warn('[provider-runtime] summary_capacity_admitted', {
                executionId: params.request.executionId,
                waitedMs: Date.now() - admissionStartedAt,
            })
        }
        const body = (await response.json()) as { execution: { id: string } }
        const executionId = body.execution?.id?.trim()
        if (!executionId) {
            throw new Error('Provider runtime did not return an execution ID')
        }

        let cancellationPromise: Promise<void> | undefined
        const requestCancellation = (): Promise<void> => {
            cancellationPromise ??= this.cancelExecutionForUser({
                userId: params.userId,
                userJwt: params.userJwt,
                executionId,
            })
            return cancellationPromise
        }
        const handleAbort = (): void => {
            void requestCancellation().catch(() => undefined)
        }
        params.signal?.addEventListener('abort', handleAbort, { once: true })

        try {
            params.signal?.throwIfAborted()
            const streamResponse = await fetchImpl(
                `${this.getServiceUrl()}/executions/${encodeURIComponent(
                    executionId,
                )}/stream`,
                {
                    method: 'GET',
                    headers: {
                        ...this.getHeaders(params),
                        Accept: 'application/x-ndjson',
                    },
                    signal: params.signal,
                },
            )
            await assertOk(streamResponse)
            const events = readNdjsonStream<AiExecutionEvent>(streamResponse)
            const signal = params.signal
            return {
                async *[Symbol.asyncIterator]() {
                    let receivedTerminalEvent = false
                    try {
                        for await (const event of events) {
                            receivedTerminalEvent =
                                receivedTerminalEvent ||
                                event.type === 'completed' ||
                                event.type === 'error'
                            yield event
                        }
                    } finally {
                        signal?.removeEventListener('abort', handleAbort)
                        if (!receivedTerminalEvent) {
                            await requestCancellation().catch(() => undefined)
                        }
                    }
                },
            }
        } catch (error) {
            params.signal?.removeEventListener('abort', handleAbort)
            await requestCancellation().catch(() => undefined)
            throw error
        }
    }

    async replayExecutionForUser(params: {
        userId: string
        userJwt?: string
        executionId: string
        afterSequence: number
        signal?: AbortSignal
    }): Promise<AsyncIterable<AiExecutionEvent>> {
        if (
            !Number.isSafeInteger(params.afterSequence) ||
            params.afterSequence < 0
        ) {
            throw new Error(
                'Provider runtime replay sequence must be a non-negative integer',
            )
        }
        const response = await (this.config.fetch ?? fetch)(
            `${this.getServiceUrl()}/executions/${encodeURIComponent(
                params.executionId,
            )}/stream?after=${params.afterSequence}`,
            {
                method: 'GET',
                headers: {
                    ...this.getHeaders(params),
                    Accept: 'application/x-ndjson',
                },
                signal: params.signal,
            },
        )
        await assertOk(response)
        return readNdjsonStream<AiExecutionEvent>(response)
    }

    async cancelExecutionForUser(params: {
        userId: string
        userJwt?: string
        executionId: string
    }): Promise<void> {
        const response = await (this.config.fetch ?? fetch)(
            `${this.getServiceUrl()}/executions/${encodeURIComponent(
                params.executionId,
            )}/cancel`,
            {
                method: 'POST',
                headers: this.getHeaders(params),
            },
        )
        await assertOk(response)
    }

    async steerExecutionForUser(params: {
        userId: string
        userJwt?: string
        executionId: string
        text: string
    }): Promise<void> {
        const text = params.text.trim()
        if (!text) {
            throw new Error('Provider steering text is required')
        }
        const response = await (this.config.fetch ?? fetch)(
            `${this.getServiceUrl()}/executions/${encodeURIComponent(
                params.executionId,
            )}/steer`,
            {
                method: 'POST',
                headers: this.getHeaders(params),
                body: JSON.stringify({ text }),
            },
        )
        await assertOk(response)
    }

    async getExecutionForUser(params: {
        userId: string
        userJwt?: string
        executionId: string
    }): Promise<AiExecution | null> {
        const response = await (this.config.fetch ?? fetch)(
            `${this.getServiceUrl()}/executions/${encodeURIComponent(
                params.executionId,
            )}`,
            { method: 'GET', headers: this.getHeaders(params) },
        )
        if (response.status === 404) return null
        await assertOk(response)
        const body = (await response.json()) as { execution: AiExecution }
        return body.execution
    }

    async startExecutionForUser(params: {
        userId: string
        userJwt?: string
        request: AiExecutionStartRequest
    }): Promise<AiExecution> {
        if (params.request.userId !== params.userId) {
            throw new Error(
                'Provider runtime request user does not match the authenticated user',
            )
        }
        const response = await (this.config.fetch ?? fetch)(
            `${this.getServiceUrl()}/executions`,
            {
                method: 'POST',
                headers: this.getHeaders(params),
                body: JSON.stringify(params.request),
            },
        )
        await assertOk(response)
        const body = (await response.json()) as { execution: AiExecution }
        return body.execution
    }

    async resolveTaskSelectionForUser(params: {
        userId: string
        userJwt?: string
        taskKind: AiRuntimeTaskKind
        connectionId?: string
        modelId?: string
    }): Promise<AiRuntimeTaskSelection> {
        const url = new URL(
            `${this.getServiceUrl()}/preferences/${encodeURIComponent(params.taskKind)}/selection`,
        )
        if (params.connectionId)
            url.searchParams.set('connectionId', params.connectionId)
        if (params.modelId) url.searchParams.set('modelId', params.modelId)
        const response = await (this.config.fetch ?? fetch)(url.toString(), {
            method: 'GET',
            headers: this.getHeaders(params),
        })
        await assertOk(response)
        const body = (await response.json()) as {
            selection: AiRuntimeTaskSelection
        }
        return body.selection
    }

    async getTaskPreferenceForUser(params: {
        userId: string
        userJwt?: string
        taskKind: AiRuntimeTaskKind
    }): Promise<AiRuntimeTaskPreference | null> {
        const response = await (this.config.fetch ?? fetch)(
            `${this.getServiceUrl()}/preferences/${encodeURIComponent(
                params.taskKind,
            )}`,
            { method: 'GET', headers: this.getHeaders(params) },
        )
        await assertOk(response)
        const body = (await response.json()) as {
            preference?: AiRuntimeTaskPreference | null
        }
        return body.preference ?? null
    }

    async updateTaskPreferenceForUser(params: {
        userId: string
        userJwt?: string
        taskKind: AiRuntimeTaskKind
        connectionId: string | null
        modelId?: string | null
        betaEnabled: boolean
    }): Promise<AiRuntimeTaskPreference> {
        const response = await (this.config.fetch ?? fetch)(
            `${this.getServiceUrl()}/preferences/${encodeURIComponent(
                params.taskKind,
            )}`,
            {
                method: 'PUT',
                headers: this.getHeaders(params),
                body: JSON.stringify({
                    connectionId: params.connectionId,
                    ...(params.modelId !== undefined
                        ? { modelId: params.modelId }
                        : {}),
                    betaEnabled: params.betaEnabled,
                }),
            },
        )
        await assertOk(response)
        const body = (await response.json()) as {
            preference: AiRuntimeTaskPreference
        }
        return body.preference
    }
}
