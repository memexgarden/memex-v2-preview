import type {
    CloudFunctionMap,
    CloudFunctionsServiceInterface,
    CloudFunctionName,
} from '@app/common/features/cloud-functions/services/types'
import type {
    SaveContentFunctionInput,
    SaveContentFunctionOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'

type DirectInvocationAdapter = {
    callFunction: (params: {
        name: string
        input?: Record<string, unknown>
        accessToken?: string
        skipJwtCheck?: boolean
    }) => Promise<unknown>
    streamCall?: (params: {
        name: string
        input?: Record<string, unknown>
        signal?: AbortSignal
        accessToken?: string
    }) => Promise<{
        data?: unknown
        stream: AsyncIterable<unknown>
    }>
    streamJsonCall?: (params: {
        name: string
        input?: Record<string, unknown>
        signal?: AbortSignal
        accessToken?: string
    }) => Promise<{
        data?: unknown
        stream: AsyncIterable<unknown>
    }>
}

export class TestCloudFunctionsService implements CloudFunctionsServiceInterface {
    private mockResponses: Map<
        string,
        (data?: Record<string, unknown>) => Promise<unknown>
    > = new Map()
    private directInvocationAdapter: DirectInvocationAdapter | null = null

    setDirectInvocationAdapter(adapter: DirectInvocationAdapter | null): void {
        this.directInvocationAdapter = adapter
    }

    setMockResponse(
        functionName: string,
        response:
            | unknown
            | ((data?: Record<string, unknown>) => Promise<unknown>),
    ): void {
        if (typeof response === 'function') {
            this.mockResponses.set(
                functionName,
                response as (
                    data?: Record<string, unknown>,
                ) => Promise<unknown>,
            )
        } else {
            this.mockResponses.set(functionName, async () => response)
        }
    }

    clearMockResponse(functionName: string): void {
        this.mockResponses.delete(functionName)
    }

    clearAllMocks(): void {
        this.mockResponses.clear()
    }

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
        Name extends Exclude<keyof CloudFunctionMap, 'save-content-entity'>,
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
        const mockResponse = this.mockResponses.get(name)
        if (!mockResponse && this.directInvocationAdapter) {
            return this.directInvocationAdapter.callFunction({
                name,
                input,
                accessToken: options?.accessToken,
                skipJwtCheck: options?.skipJwtCheck,
            })
        }

        if (name === 'save-content-entity') {
            return this.call('save-content-entity', input)
        }
        return this.call(name, input)
    }

    call: CloudFunctionsServiceInterface['call'] = async <T = unknown>(
        functionName: string,
        data: Record<string, unknown> = {},
        options?: { accessToken?: string },
    ) => {
        const mockResponse = this.mockResponses.get(functionName)
        if (mockResponse) {
            return (await mockResponse(data)) as T
        }

        if (this.directInvocationAdapter) {
            return this.directInvocationAdapter.callFunction({
                name: functionName,
                input: data,
                accessToken: options?.accessToken,
            }) as Promise<T>
        }

        return {} as T
    }

    streamCall: CloudFunctionsServiceInterface['streamCall'] = async <
        ChunkType = unknown,
        T = unknown,
    >(
        functionName: string,
        data: Record<string, unknown> = {},
        options: { signal?: AbortSignal; accessToken?: string } = {},
    ): Promise<{
        data: Promise<T>
        stream: AsyncIterable<ChunkType>
    }> => {
        const mockResponse = this.mockResponses.get(functionName)
        let result: T

        if (mockResponse) {
            result = (await mockResponse(data)) as T
        } else {
            if (this.directInvocationAdapter?.streamCall) {
                const directResult =
                    await this.directInvocationAdapter.streamCall({
                        name: functionName,
                        input: data,
                        signal: options.signal,
                        accessToken: options.accessToken,
                    })

                return {
                    data: Promise.resolve(directResult.data as T),
                    stream: directResult.stream as AsyncIterable<ChunkType>,
                }
            }

            result = {} as T
        }

        // Create a simple async iterable that yields nothing
        const emptyStream: AsyncIterable<ChunkType> = {
            async *[Symbol.asyncIterator]() {
                // Yield nothing
                if (options.signal?.aborted) {
                    yield* []
                }
            },
        }

        return {
            data: Promise.resolve(result),
            stream: emptyStream,
        }
    }

    streamJsonCall: CloudFunctionsServiceInterface['streamJsonCall'] = async <
        ChunkType = unknown,
        T = unknown,
    >(
        functionName: string,
        data: Record<string, unknown> = {},
        options?: { signal?: AbortSignal; accessToken?: string },
    ): Promise<{
        data: Promise<T>
        stream: AsyncIterable<ChunkType>
    }> => {
        const mockResponse = this.mockResponses.get(functionName)
        const result = mockResponse
            ? await mockResponse(data)
            : this.directInvocationAdapter?.streamJsonCall
              ? await this.directInvocationAdapter.streamJsonCall({
                    name: functionName,
                    input: data,
                    signal: options?.signal,
                    accessToken: options?.accessToken,
                })
              : undefined

        const streamSource =
            result &&
            typeof result === 'object' &&
            'stream' in result &&
            (result as { stream?: unknown }).stream != null
                ? (result as { stream: unknown }).stream
                : result

        const stream: AsyncIterable<ChunkType> =
            streamSource &&
            typeof streamSource === 'object' &&
            Symbol.asyncIterator in streamSource
                ? (streamSource as AsyncIterable<ChunkType>)
                : Array.isArray(streamSource)
                  ? {
                        async *[Symbol.asyncIterator]() {
                            yield* streamSource as ChunkType[]
                        },
                    }
                  : {
                        async *[Symbol.asyncIterator]() {
                            yield* []
                        },
                    }

        const responseData =
            result && typeof result === 'object' && 'data' in result
                ? (result as { data?: T }).data
                : undefined

        return {
            data: Promise.resolve(responseData as T),
            stream,
        }
    }

    fetchTweet: CloudFunctionsServiceInterface['fetchTweet'] = (input) =>
        this.call('fetch-tweet', input as unknown as Record<string, unknown>)

    fetchFavicon: CloudFunctionsServiceInterface['fetchFavicon'] = (input) =>
        this.call('fetch-favicon', input as unknown as Record<string, unknown>)

    fetchYoutubeTranscript: CloudFunctionsServiceInterface['fetchYoutubeTranscript'] =
        (input) =>
            this.call(
                'fetch-youtube-transcript',
                input as unknown as Record<string, unknown>,
            )

    analyzeImageContent: CloudFunctionsServiceInterface['analyzeImageContent'] =
        (input) => this.call('analyze-image-content', input)

    saveLinkedInPost: CloudFunctionsServiceInterface['saveLinkedInPost'] = (
        input,
    ) => this.call('save-linked-in-post', input)

    fetchImageProxy: CloudFunctionsServiceInterface['fetchImageProxy'] = (
        input,
    ) => this.call('fetch-image-proxy', { url: input.url })
}
