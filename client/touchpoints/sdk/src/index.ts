import type {
    AgentCreateUserInput,
    AgentCreateUserOutput,
    AgentCreateUserRequestOptions,
    GetAvailableTagNamesOutput,
    MemexRequestOptions,
    AddNoteToContentInput,
    AddNoteToContentOutput,
    SaveContentByUrlInput,
    SaveContentByUrlOutput,
    SaveContentEntityInput,
    SaveContentEntityOutput,
    SearchContentInput,
    SearchContentOutput,
    AvailablePlansOutput,
} from './types.js'

export * from './types.js'

export type MemexFetch = typeof fetch

export type MemexClientOptions = {
    baseUrl?: string
    apiKey?: string
    bearerToken?: string
    fetch?: MemexFetch
    headers?: HeadersInit
}

type JsonBody = Record<string, unknown>

const DEFAULT_BASE_URL = 'https://memex.garden/api'

function trimTrailingSlash(value: string): string {
    return value.replace(/\/+$/, '')
}

function buildHeaders(init?: HeadersInit): Headers {
    return new Headers(init)
}

function readErrorMessage(payload: unknown): string | undefined {
    if (!payload || typeof payload !== 'object') {
        return undefined
    }

    const record = payload as Record<string, unknown>
    const candidates = [
        record.message,
        record.error,
        record.details,
        record.msg,
    ].filter((value): value is string => typeof value === 'string')

    return candidates.find((value) => value.trim().length > 0)?.trim()
}

export class MemexApiError extends Error {
    constructor(
        message: string,
        readonly status: number,
        readonly responseBody?: unknown,
        readonly errorCode?: string,
    ) {
        super(message)
        this.name = 'MemexApiError'
    }
}

export class MemexClient {
    private readonly baseUrl: string
    private readonly fetchImpl: MemexFetch
    private readonly defaultHeaders: HeadersInit
    private apiKey?: string
    private bearerToken?: string

    constructor(options: MemexClientOptions = {}) {
        this.baseUrl = trimTrailingSlash(options.baseUrl ?? DEFAULT_BASE_URL)
        this.fetchImpl = options.fetch ?? globalThis.fetch
        if (typeof this.fetchImpl !== 'function') {
            throw new Error(
                'No fetch implementation was provided. Pass options.fetch in runtimes without global fetch.',
            )
        }
        this.defaultHeaders = options.headers ?? {}
        this.apiKey = options.apiKey
        this.bearerToken = options.bearerToken
    }

    setApiKey(apiKey: string | undefined): void {
        this.apiKey = apiKey
    }

    setBearerToken(bearerToken: string | undefined): void {
        this.bearerToken = bearerToken
    }

    async search(
        input: SearchContentInput,
        options?: MemexRequestOptions,
    ): Promise<SearchContentOutput> {
        return this.postJson('/search', input, options)
    }

    async searchContent(
        input: SearchContentInput,
        options?: MemexRequestOptions,
    ): Promise<SearchContentOutput> {
        return this.search(input, options)
    }

    async saveContentByUrl(
        input: SaveContentByUrlInput,
        options?: MemexRequestOptions,
    ): Promise<SaveContentByUrlOutput> {
        return this.postJson('/save-content-by-url', input, options)
    }

    async saveContentEntity(
        input: SaveContentEntityInput,
        options?: MemexRequestOptions,
    ): Promise<SaveContentEntityOutput> {
        return this.postJson('/save-content-entity', input, options)
    }

    async addNoteToContent(
        input: AddNoteToContentInput,
        options?: MemexRequestOptions,
    ): Promise<AddNoteToContentOutput> {
        return this.postJson('/add-note-to-content', input, options)
    }

    async getAvailablePlans(
        options?: MemexRequestOptions,
    ): Promise<AvailablePlansOutput> {
        return this.postJson('/get-available-plans', {}, options)
    }

    async getAvailableTagNames(
        options?: MemexRequestOptions,
    ): Promise<GetAvailableTagNamesOutput> {
        return this.postJson('/get-available-tag-names', {}, options)
    }

    async agentCreateUser(
        input: AgentCreateUserInput,
        options: AgentCreateUserRequestOptions,
    ): Promise<AgentCreateUserOutput> {
        const headers = buildHeaders(options.headers)
        headers.set('x-agent-service-token', options.agentServiceToken)

        return this.postJson('/agent-create-user', input, {
            ...options,
            headers,
        })
    }

    private resolveAuthHeader(
        options?: MemexRequestOptions,
    ): [string, string] | undefined {
        if (options?.bearerToken) {
            return ['Authorization', `Bearer ${options.bearerToken}`]
        }
        if (options?.apiKey) {
            return ['X-Api-Key', options.apiKey]
        }
        if (this.bearerToken) {
            return ['Authorization', `Bearer ${this.bearerToken}`]
        }
        if (this.apiKey) {
            return ['X-Api-Key', this.apiKey]
        }
        return undefined
    }

    private async postJson<ResponseBody>(
        path: string,
        body: JsonBody,
        options?: MemexRequestOptions,
    ): Promise<ResponseBody> {
        const headers = buildHeaders(this.defaultHeaders)
        headers.set('Content-Type', 'application/json')

        const authHeader = this.resolveAuthHeader(options)
        if (authHeader) {
            headers.set(authHeader[0], authHeader[1])
        }

        for (const [key, value] of buildHeaders(options?.headers).entries()) {
            headers.set(key, value)
        }

        const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            signal: options?.signal,
        })

        if (response.ok) {
            const body: unknown = await response.json()
            if (
                body == null ||
                typeof body !== 'object' ||
                Array.isArray(body)
            ) {
                throw new MemexApiError(
                    'Expected a JSON object in the Memex API response',
                    response.status,
                )
            }
            return body as ResponseBody
        }

        const contentType =
            response.headers.get('content-type')?.toLowerCase() ?? ''
        const parsedBody = contentType.includes('application/json')
            ? await response.json().catch(() => undefined)
            : await response.text().catch(() => undefined)

        const errorMessage =
            readErrorMessage(parsedBody) ??
            `${response.status} ${response.statusText}`.trim()
        const errorCode =
            parsedBody &&
            typeof parsedBody === 'object' &&
            typeof (parsedBody as Record<string, unknown>).errorCode ===
                'string'
                ? ((parsedBody as Record<string, unknown>).errorCode as string)
                : undefined

        throw new MemexApiError(
            errorMessage,
            response.status,
            parsedBody,
            errorCode,
        )
    }
}
