import { authForDataClient } from '@/features/auth/services/memex-auth-client'
import { getFaviconAssetPathForHost } from '@app/common/features/favicons/asset-path'
import type { CommonClientServiceDeps } from '@/services/types'
import type {
    CloudFunctionsServiceInterface,
    CloudFunctionName,
    CloudFunctionMap,
    CloudFunctionRequestHeaders,
    CloudFunctionRequestHeadersProvider,
} from '@app/common/features/cloud-functions/services/types'
import type {
    SaveContentFunctionInput,
    SaveContentFunctionOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type { CommonDataClient } from '@app/common/storage/database-client-types'
import {
    AI_RUNTIME_PROVIDERS,
    type AiRuntimeProvider,
} from '@app/common/features/ai-runtime/providers'
import { MEMEX_TEST_FUNCTION_HEADERS_GLOBAL_KEY } from './constants'
import {
    buildStreamFunctionRequestHeaders,
    filterFunctionRequestHeaders,
    getCloudFunctionUrl,
} from './function-request'
import { parseCompatibilityErrorEnvelope } from '@app/common/features/self-hosting/compatibility-envelope'
import { MEMEX_API_KEY_HEADER } from '@app/common/features/self-hosting/endpoints'
import type { MemexCompatibilityErrorEnvelope } from '@app/common/features/self-hosting/contracts'

export interface Deps extends CommonClientServiceDeps {
    db: CommonDataClient
    getApiUrl: () => string
    getFunctionsUrl: () => string
    getPublishableKey: () => string
    fetch?: typeof fetch
    getAccessToken?: () => Promise<string | undefined>
    getFunctionRequestHeaders?: CloudFunctionRequestHeadersProvider
    onCompatibilityError?: (
        envelope: MemexCompatibilityErrorEnvelope,
    ) => void | Promise<void>
}

type FunctionResponseError = {
    message: string | null
    errorCode?: string
    provider?: AiRuntimeProvider
}

const isLocalRuntimeUrl = (url: string): boolean => {
    const normalized = url.toLowerCase()
    return (
        normalized.includes('127.0.0.1') ||
        normalized.includes('localhost') ||
        normalized.includes('10.0.2.2') ||
        normalized.includes('0.0.0.0')
    )
}

function isCloudFunctionReachabilityError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }

    const errorObj = error as {
        message?: unknown
        error?: unknown
        details?: unknown
        name?: unknown
        code?: unknown
    }
    const details = [
        errorObj.message,
        errorObj.error,
        errorObj.details,
        errorObj.name,
        errorObj.code,
    ]
        .filter((value): value is string => typeof value === 'string')
        .join(' ')
        .toLowerCase()

    return (
        details.includes('failed to send a request to the edge function') ||
        details.includes('network request failed') ||
        details.includes('failed to fetch') ||
        details.includes('load failed') ||
        details.includes('timed out') ||
        details.includes('timeout') ||
        details.includes('offline') ||
        details.includes('internet connection') ||
        details.includes('network connection') ||
        details.includes('nsurlerrordomain') ||
        details.includes('econnreset') ||
        details.includes('econnaborted') ||
        details.includes('enotfound')
    )
}

// TODO: Properly flesh this out so possible cloud function calls are centralized and fully typed
export class CloudFunctionsService implements CloudFunctionsServiceInterface {
    constructor(private readonly deps: Deps) {}

    private shouldOmitLocalAnonymousAuthHeaders(accessToken?: string): boolean {
        return this.isLocalFunctionsRuntime() && !accessToken
    }

    private getFunctionRequestHeaders(): CloudFunctionRequestHeaders {
        const globalHeaders = (
            globalThis as typeof globalThis & {
                [MEMEX_TEST_FUNCTION_HEADERS_GLOBAL_KEY]?:
                    | CloudFunctionRequestHeaders
                    | CloudFunctionRequestHeadersProvider
            }
        )[MEMEX_TEST_FUNCTION_HEADERS_GLOBAL_KEY]
        return filterFunctionRequestHeaders(
            this.deps.getFunctionRequestHeaders?.() ??
                (typeof globalHeaders === 'function'
                    ? globalHeaders()
                    : globalHeaders),
        )
    }

    private isLocalFunctionsRuntime(): boolean {
        return isLocalRuntimeUrl(this.deps.getFunctionsUrl())
    }

    private async invokeFunctionViaDirectFetch<Name extends CloudFunctionName>(
        name: Name,
        input: CloudFunctionMap[Name]['input'],
        options?: {
            accessToken?: string
            signal?: AbortSignal
        },
    ): Promise<{
        data: CloudFunctionMap[Name]['output'] | null
        error: unknown
    }> {
        const url = getCloudFunctionUrl(this.deps.getFunctionsUrl(), name)
        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            ...this.getFunctionRequestHeaders(),
        }
        const shouldOmitAuthHeaders = this.shouldOmitLocalAnonymousAuthHeaders(
            options?.accessToken,
        )

        if (!shouldOmitAuthHeaders) {
            headers[MEMEX_API_KEY_HEADER] = this.deps.getPublishableKey()
        }

        if (options?.accessToken) {
            headers.Authorization = `Bearer ${options.accessToken}`
        }

        try {
            const response = await (this.deps.fetch ?? fetch)(url, {
                method: 'POST',
                headers,
                body: JSON.stringify(input ?? {}),
                signal: options?.signal,
            })
            if (!response.ok) {
                return {
                    data: null,
                    error: {
                        message: 'Edge Function returned a non-2xx status code',
                        context: response,
                    },
                }
            }

            const contentType =
                response.headers.get('content-type')?.toLowerCase() ?? ''
            if (contentType.includes('application/json')) {
                return {
                    data: (await response.json()) as CloudFunctionMap[Name]['output'],
                    error: null,
                }
            }

            return {
                data:
                    ((await response.text()) as unknown as CloudFunctionMap[Name]['output']) ??
                    null,
                error: null,
            }
        } catch (error) {
            return {
                data: null,
                error,
            }
        }
    }

    private async extractErrorMessageFromResponse(
        response: Response,
    ): Promise<FunctionResponseError> {
        const contentType =
            response.headers.get('content-type')?.toLowerCase() ?? ''
        const trimmed = (value: string) => value.trim()

        try {
            if (contentType.includes('application/json')) {
                const parsed = (await response.clone().json()) as {
                    message?: unknown
                    error?: unknown
                    details?: unknown
                    msg?: unknown
                    errorCode?: unknown
                    provider?: unknown
                }
                const compatibility = parseCompatibilityErrorEnvelope(parsed)
                if (compatibility) {
                    try {
                        await this.deps.onCompatibilityError?.(compatibility)
                    } catch (error) {
                        this.deps
                            .getServices()
                            .errorHandling.captureError(error, {
                                context:
                                    'Cloud function compatibility callback failed',
                                errorClass: 'yellow',
                            })
                    }
                }
                const candidate = [
                    parsed.message,
                    parsed.error,
                    parsed.details,
                    parsed.msg,
                ]
                    .filter(
                        (value): value is string =>
                            typeof value === 'string' &&
                            value.trim().length > 0,
                    )
                    .map(trimmed)[0]
                const provider = (
                    AI_RUNTIME_PROVIDERS as readonly unknown[]
                ).includes(parsed.provider)
                    ? (parsed.provider as AiRuntimeProvider)
                    : undefined
                if (candidate) {
                    return {
                        message: candidate,
                        errorCode:
                            typeof parsed.errorCode === 'string'
                                ? parsed.errorCode
                                : undefined,
                        provider,
                    }
                }

                if (typeof parsed.errorCode === 'string') {
                    return {
                        message: null,
                        errorCode: parsed.errorCode,
                        provider,
                    }
                }
            }
        } catch {
            // no-op: fall back to raw text body
        }

        try {
            const bodyText = (await response.clone().text()).trim()
            if (bodyText.length > 0) {
                return { message: bodyText.slice(0, 500) }
            }
        } catch {
            // no-op
        }

        return { message: null }
    }

    private isLocalRuntimeDnsResolutionFailure(
        responseMessage: string | null,
    ): boolean {
        if (!this.isLocalFunctionsRuntime() || !responseMessage) {
            return false
        }

        const normalizedMessage = responseMessage.toLowerCase()
        return (
            normalizedMessage.includes('name resolution failed') ||
            normalizedMessage.includes('service temporarily unavailable')
        )
    }

    private async normalizeFunctionInvokeError<Name extends CloudFunctionName>(
        error: unknown,
        functionName: Name,
    ): Promise<unknown> {
        if (!error || typeof error !== 'object') {
            return error
        }

        const errorObj = error as {
            context?: unknown
            message?: unknown
        }
        const response =
            errorObj.context instanceof Response ? errorObj.context : null

        if (!response) {
            if (isCloudFunctionReachabilityError(error)) {
                const normalizedError = new Error(
                    `[CloudFunctionsService] ${String(
                        functionName,
                    )} could not reach Memex. Check your internet connection and try again.`,
                )
                ;(normalizedError as Error & { cause?: unknown }).cause = error
                return normalizedError
            }
            return error
        }

        const statusText = response.statusText ? ` ${response.statusText}` : ''
        const {
            message: responseMessage,
            errorCode,
            provider,
        } = await this.extractErrorMessageFromResponse(response)
        const normalizedMessage =
            response.status === 503 &&
            this.isLocalRuntimeDnsResolutionFailure(responseMessage)
                ? `[CloudFunctionsService] ${String(
                      functionName,
                  )} failed (${response.status}${statusText}): Local Memex services are unavailable right now. Restart the local Memex backend and try again.`
                : `[CloudFunctionsService] ${String(
                      functionName,
                  )} failed (${response.status}${statusText})${
                      responseMessage ? `: ${responseMessage}` : ''
                  }`

        const normalizedError = new Error(normalizedMessage)
        ;(normalizedError as Error & { cause?: unknown }).cause = error
        if (errorCode) {
            ;(normalizedError as Error & { errorCode?: string }).errorCode =
                errorCode
        }
        if (provider) {
            ;(
                normalizedError as Error & { provider?: AiRuntimeProvider }
            ).provider = provider
        }
        return normalizedError
    }

    private isInvalidJwtError(error: unknown): boolean {
        if (!error || typeof error !== 'object') {
            return false
        }

        const errorObj = error as {
            message?: unknown
            error?: unknown
            details?: unknown
            status?: unknown
            code?: unknown
            context?: unknown
        }

        const details = [errorObj.message, errorObj.error, errorObj.details]
            .filter((value): value is string => typeof value === 'string')
            .map((value) => value.toLowerCase())

        const containsJwtMessage = details.some(
            (detail) =>
                detail.includes('invalid jwt') ||
                detail.includes('jwt is invalid') ||
                detail.includes('jwt malformed') ||
                detail.includes('token verification failed'),
        )

        const numericStatus =
            typeof errorObj.status === 'number'
                ? errorObj.status
                : typeof errorObj.code === 'number'
                  ? errorObj.code
                  : null

        if (containsJwtMessage) {
            return true
        }

        if (
            numericStatus === 401 &&
            details.some((detail) => detail.includes('jwt'))
        ) {
            return true
        }

        if (
            errorObj.context instanceof Response &&
            errorObj.context.status === 401
        ) {
            return true
        }

        return false
    }

    private isTransientLocalFunctionError(error: unknown): boolean {
        if (!this.isLocalFunctionsRuntime()) {
            return false
        }
        if (!error || typeof error !== 'object') {
            return false
        }

        const errorObj = error as {
            status?: unknown
            code?: unknown
            context?: unknown
            message?: unknown
            error?: unknown
            details?: unknown
        }
        const responseStatus =
            errorObj.context instanceof Response
                ? errorObj.context.status
                : null
        const numericStatus =
            responseStatus ??
            (typeof errorObj.status === 'number'
                ? errorObj.status
                : typeof errorObj.code === 'number'
                  ? errorObj.code
                  : null)
        const details = [errorObj.message, errorObj.error, errorObj.details]
            .filter((value): value is string => typeof value === 'string')
            .map((value) => value.toLowerCase())
        const hasTransientRuntimeMessage = details.some(
            (detail) =>
                detail.includes('error reading a body from connection') ||
                detail.includes('service unavailable'),
        )

        return (
            numericStatus === 502 ||
            numericStatus === 503 ||
            numericStatus === 504 ||
            hasTransientRuntimeMessage
        )
    }

    private async sleep(ms: number): Promise<void> {
        await new Promise((resolve) => setTimeout(resolve, ms))
    }

    private async tryRefreshAccessToken(): Promise<string | undefined> {
        const configured = await this.deps.getAccessToken?.()
        if (configured) return configured

        const auth = authForDataClient(this.deps.db)
        if (!(await auth.getSession())) return undefined
        return (await auth.refreshSession()).access_token
    }

    private async resolveStreamAccessToken(options?: {
        accessToken?: string
    }): Promise<string | undefined> {
        const configured =
            options?.accessToken ?? (await this.deps.getAccessToken?.())
        if (configured) return configured

        const auth = authForDataClient(this.deps.db)
        return (await auth.getSession())?.access_token
    }

    private async openStreamResponse(
        functionName: string,
        data?: Record<string, unknown>,
        options?: {
            signal?: AbortSignal
            accessToken?: string
            skipJwtCheck?: boolean
        },
    ): Promise<Response> {
        const { errorHandling } = this.deps.getServices()
        const url = getCloudFunctionUrl(
            this.deps.getFunctionsUrl(),
            functionName,
        )
        const openStream = async (accessToken?: string): Promise<Response> => {
            const shouldOmitAuthHeaders =
                this.shouldOmitLocalAnonymousAuthHeaders(accessToken)
            return (this.deps.fetch ?? fetch)(url, {
                method: 'POST',
                headers: buildStreamFunctionRequestHeaders({
                    functionRequestHeaders: this.getFunctionRequestHeaders(),
                    anonKey: this.deps.getPublishableKey(),
                    accessToken,
                    omitApiKey: shouldOmitAuthHeaders,
                }),
                body: JSON.stringify(data ?? {}),
                signal: options?.signal,
            })
        }
        const ensureStreamBody = (response: Response): Response => {
            if (!response.body) {
                throw new Error('No response body')
            }
            return response
        }
        const throwTerminalStreamError = (
            response: Response,
            {
                message: responseMessage,
                errorCode,
                provider,
            }: FunctionResponseError,
        ): never => {
            const err = new Error(
                `Stream function failed: ${response.status} ${response.statusText}${responseMessage ? ` ${responseMessage}` : ''}`,
            )
            if (errorCode) {
                ;(err as Error & { errorCode?: string }).errorCode = errorCode
            }
            if (provider) {
                ;(err as Error & { provider?: AiRuntimeProvider }).provider =
                    provider
            }
            if (options?.signal?.aborted) {
                throw err
            }
            errorHandling.captureError(err, {
                errorClass: 'red',
                context: `[CloudFunctionsService] streamCall failed: ${functionName}`,
            })
            throw err
        }
        const throwOpenStreamError = (error: unknown): never => {
            if (options?.signal?.aborted) {
                throw error
            }
            const normalizedError = isCloudFunctionReachabilityError(error)
                ? Object.assign(
                      new Error(
                          `[CloudFunctionsService] ${String(
                              functionName,
                          )} could not reach Memex. Check your internet connection and try again.`,
                      ),
                      { cause: error },
                  )
                : error
            errorHandling.captureError(normalizedError, {
                errorClass: 'red',
                context: `[CloudFunctionsService] streamCall failed: ${functionName}`,
            })
            throw normalizedError
        }

        let response!: Response

        try {
            const accessToken = await this.resolveStreamAccessToken(options)
            response = await openStream(accessToken)
        } catch (error) {
            throwOpenStreamError(error)
        }

        if (response.ok) {
            return ensureStreamBody(response)
        }

        const errorDetails =
            await this.extractErrorMessageFromResponse(response)
        const error = {
            status: response.status,
            message:
                errorDetails.message ??
                `${response.status} ${response.statusText}`.trim(),
            context: response,
        }

        const shouldRetryWithRefreshedToken =
            !options?.accessToken &&
            !options?.skipJwtCheck &&
            this.isInvalidJwtError(error)

        if (!shouldRetryWithRefreshedToken) {
            return throwTerminalStreamError(response, errorDetails)
        }

        const refreshedToken =
            await this.tryRefreshAccessToken().catch(throwOpenStreamError)
        if (!refreshedToken)
            return throwTerminalStreamError(response, errorDetails)

        try {
            response = await openStream(refreshedToken)
        } catch (retryError) {
            throwOpenStreamError(retryError)
        }

        if (response.ok) {
            return ensureStreamBody(response)
        }

        return throwTerminalStreamError(
            response,
            await this.extractErrorMessageFromResponse(response),
        )
    }

    private async invokeFunction<Name extends CloudFunctionName>(
        name: Name,
        input: CloudFunctionMap[Name]['input'],
        options?: { accessToken?: string; skipJwtCheck?: boolean },
    ) {
        if (options?.skipJwtCheck && !options.accessToken) {
            return this.invokeFunctionViaDirectFetch(name, input)
        }

        return this.deps.db.functions.invoke(name, {
            body: input ?? {},
            headers: {
                ...this.getFunctionRequestHeaders(),
                ...(options?.accessToken
                    ? { Authorization: `Bearer ${options.accessToken}` }
                    : {}),
            },
        })
    }

    call: CloudFunctionsServiceInterface['call'] = (
        functionName,
        data,
        options,
    ) =>
        this.callFunction(
            functionName as never,
            data as never,
            {
                captureError: true,
                accessToken: options?.accessToken,
                skipJwtCheck: options?.skipJwtCheck,
            },
            // oxlint-disable-next-line typescript/no-explicit-any
        ) as Promise<any>

    async callFunction<Input extends SaveContentFunctionInput>(
        name: 'save-content-entity',
        input: Input,
        options?: {
            captureError?: boolean
            accessToken?: string
            skipJwtCheck?: boolean
        },
    ): Promise<SaveContentFunctionOutput<Input>>
    async callFunction<
        Name extends Exclude<CloudFunctionName, 'save-content-entity'>,
    >(
        name: Name,
        input: CloudFunctionMap[Name]['input'],
        options?: {
            captureError?: boolean
            accessToken?: string
            skipJwtCheck?: boolean
        },
    ): Promise<CloudFunctionMap[Name]['output']>
    async callFunction(
        name: CloudFunctionName,
        input: Record<string, unknown>,
        options?: {
            captureError?: boolean
            accessToken?: string
            skipJwtCheck?: boolean
        },
    ) {
        const { errorHandling } = this.deps.getServices()
        try {
            let accessToken = options?.skipJwtCheck
                ? (options?.accessToken ?? (await this.deps.getAccessToken?.()))
                : await this.resolveStreamAccessToken(options)

            const shouldPreferDirectFetch =
                this.isLocalFunctionsRuntime() &&
                Object.keys(this.getFunctionRequestHeaders()).length > 0

            const invokeWithPreferredTransport = async () => {
                if (!shouldPreferDirectFetch) {
                    return this.invokeFunction(name, input, {
                        accessToken,
                        skipJwtCheck: options?.skipJwtCheck,
                    })
                }

                return this.invokeFunctionViaDirectFetch(name, input, {
                    accessToken,
                })
            }

            let { data, error } = await invokeWithPreferredTransport()

            const shouldRetryWithRefreshedToken =
                !options?.accessToken &&
                !options?.skipJwtCheck &&
                this.isInvalidJwtError(error)

            if (shouldRetryWithRefreshedToken) {
                const refreshedAccessToken = await this.tryRefreshAccessToken()
                if (refreshedAccessToken) {
                    accessToken = refreshedAccessToken
                    ;({ data, error } = await invokeWithPreferredTransport())
                }
            }

            const localTransientRetries = 5
            for (
                let attempt = 0;
                attempt < localTransientRetries &&
                this.isTransientLocalFunctionError(error);
                attempt++
            ) {
                await this.sleep(300 * (attempt + 1))
                ;({ data, error } = await invokeWithPreferredTransport())
            }

            if (error) {
                throw error
            }

            return data
        } catch (error) {
            const normalizedError = await this.normalizeFunctionInvokeError(
                error,
                name,
            )
            if (options?.captureError) {
                errorHandling.captureError(normalizedError, {
                    errorClass: 'red',
                    context: `[CloudFunctionsService] Function call failed: ${name}`,
                })
            }
            throw normalizedError
        }
    }

    streamCall = (async (
        functionName: string,
        data?: Record<string, unknown>,
        options: {
            signal?: AbortSignal
            accessToken?: string
            skipJwtCheck?: boolean
        } = {},
    ) => {
        const response = await this.openStreamResponse(
            functionName,
            data,
            options,
        )
        const body = response.body!

        const streamGenerator = async function* (): AsyncGenerator<string> {
            const reader = body.getReader()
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
                        if (!trimmed) continue
                        try {
                            const parsed = JSON.parse(trimmed) as {
                                content?: string
                                done?: boolean
                                error?: string
                            }
                            if (parsed.error) {
                                throw new Error(parsed.error)
                            }
                            if (parsed.done) {
                                return
                            }
                            if (typeof parsed.content === 'string') {
                                yield parsed.content
                            }
                        } catch (e) {
                            if (e instanceof Error && e.message !== trimmed) {
                                throw e
                            }
                        }
                    }
                }
                const finalLine = (buffer + decoder.decode()).trim()
                if (finalLine) {
                    const parsed = JSON.parse(finalLine) as {
                        content?: string
                        done?: boolean
                        error?: string
                    }
                    if (parsed.error) {
                        throw new Error(parsed.error)
                    }
                    if (typeof parsed.content === 'string') {
                        yield parsed.content
                    }
                }
            } finally {
                reader.releaseLock()
            }
        }

        return {
            stream: streamGenerator(),
            data: Promise.resolve(undefined),
        } as unknown as Awaited<
            ReturnType<CloudFunctionsServiceInterface['streamCall']>
        >
    }) as CloudFunctionsServiceInterface['streamCall']

    streamJsonCall = (async <ChunkType = unknown, T = unknown>(
        functionName: string,
        data?: Record<string, unknown>,
        options: {
            signal?: AbortSignal
            accessToken?: string
            skipJwtCheck?: boolean
        } = {},
    ) => {
        const response = await this.openStreamResponse(
            functionName,
            data,
            options,
        )
        const body = response.body!
        const isTransientLocalFunctionError =
            this.isTransientLocalFunctionError.bind(this)

        const streamGenerator = async function* (): AsyncGenerator<ChunkType> {
            const reader = body.getReader()
            const decoder = new TextDecoder()
            let buffer = ''
            let sawTerminalCompleteEvent = false

            try {
                while (true) {
                    let nextChunk: ReadableStreamReadResult<Uint8Array>
                    try {
                        nextChunk = await reader.read()
                    } catch (error) {
                        if (
                            sawTerminalCompleteEvent &&
                            isTransientLocalFunctionError(error)
                        ) {
                            return
                        }
                        throw error
                    }
                    const { done, value } = nextChunk
                    if (done) {
                        break
                    }

                    buffer += decoder.decode(value, { stream: true })
                    const lines = buffer.split('\n')
                    buffer = lines.pop() ?? ''

                    for (const line of lines) {
                        const trimmed = line.trim()
                        if (!trimmed) {
                            continue
                        }

                        const parsed = JSON.parse(trimmed) as {
                            done?: boolean
                            error?: string
                            type?: string
                        }

                        if (parsed.done) {
                            return
                        }
                        if (
                            typeof parsed.error === 'string' &&
                            typeof parsed.type !== 'string'
                        ) {
                            if (
                                sawTerminalCompleteEvent &&
                                isTransientLocalFunctionError({
                                    message: parsed.error,
                                })
                            ) {
                                return
                            }
                            throw new Error(parsed.error)
                        }
                        if (parsed.type === 'complete') {
                            sawTerminalCompleteEvent = true
                        }

                        yield parsed as ChunkType
                    }
                }

                const trailing = buffer.trim()
                if (!trailing) {
                    return
                }

                const parsed = JSON.parse(trailing) as {
                    done?: boolean
                    error?: string
                    type?: string
                }
                if (parsed.done) {
                    return
                }
                if (
                    typeof parsed.error === 'string' &&
                    typeof parsed.type !== 'string'
                ) {
                    if (
                        sawTerminalCompleteEvent &&
                        isTransientLocalFunctionError({
                            message: parsed.error,
                        })
                    ) {
                        return
                    }
                    throw new Error(parsed.error)
                }
                if (parsed.type === 'complete') {
                    sawTerminalCompleteEvent = true
                }

                yield parsed as ChunkType
            } finally {
                reader.releaseLock()
            }
        }

        return {
            stream: streamGenerator(),
            data: Promise.resolve(undefined as T),
        }
    }) as CloudFunctionsServiceInterface['streamJsonCall']

    fetchTweet: CloudFunctionsServiceInterface['fetchTweet'] = (input) =>
        this.callFunction('fetch-tweet', input, { captureError: true })

    fetchFavicon: CloudFunctionsServiceInterface['fetchFavicon'] = async (
        input,
    ) => {
        const assetPath = getFaviconAssetPathForHost(input.domain)
        if (assetPath) {
            const url = getCloudFunctionUrl(
                this.deps.getFunctionsUrl(),
                `public-image/${assetPath}`,
            )
            try {
                const response = await (this.deps.fetch ?? fetch)(url)
                if (response.ok) {
                    return {
                        status: 'success',
                        domain: input.domain,
                        favicon_url: url,
                        mimeType:
                            response.headers.get('content-type') || 'image/png',
                        data: new Uint8Array(await response.arrayBuffer()),
                    }
                }
            } catch (error) {
                this.deps.getServices().errorHandling.captureError(error, {
                    errorClass: 'yellow',
                    context: 'Reading a cached favicon',
                })
            }
        }
        return this.callFunction('fetch-favicon', input, { captureError: true })
    }

    fetchYoutubeTranscript: CloudFunctionsServiceInterface['fetchYoutubeTranscript'] =
        (input) =>
            this.callFunction('fetch-youtube-transcript', input, {
                captureError: true,
            })

    analyzeImageContent: CloudFunctionsServiceInterface['analyzeImageContent'] =
        (input) =>
            this.callFunction('analyze-image-content', input, {
                captureError: true,
            })

    fetchImageProxy: CloudFunctionsServiceInterface['fetchImageProxy'] = (
        input,
    ) =>
        this.callFunction(
            'fetch-image-proxy',
            { url: input.url },
            {
                captureError: true,
            },
        )

    saveLinkedInPost: CloudFunctionsServiceInterface['saveLinkedInPost'] = (
        input,
    ) =>
        this.callFunction('save-linked-in-post', input, {
            captureError: true,
        })

    async warmUpFunction<Name extends CloudFunctionName>(
        name: Name,
        input: CloudFunctionMap[Name]['input'],
        options?: {
            signal?: AbortSignal
            timeoutMs?: number
        },
    ): Promise<void> {
        const timeoutMs = options?.timeoutMs ?? 5_000
        if (options?.signal?.aborted) {
            return
        }
        const controller = new AbortController()
        const onParentAbort = () => controller.abort()
        options?.signal?.addEventListener('abort', onParentAbort, {
            once: true,
        })
        const timeout = setTimeout(() => controller.abort(), timeoutMs)
        try {
            const accessToken =
                name === 'stream-search'
                    ? await this.resolveStreamAccessToken()
                    : undefined
            if (controller.signal.aborted) return
            const { error } = await this.invokeFunctionViaDirectFetch(
                name,
                input,
                {
                    accessToken,
                    signal: controller.signal,
                },
            )
            if (error && !options?.signal?.aborted) {
                throw await this.normalizeFunctionInvokeError(error, name)
            }
        } finally {
            clearTimeout(timeout)
            options?.signal?.removeEventListener('abort', onParentAbort)
        }
    }
}
