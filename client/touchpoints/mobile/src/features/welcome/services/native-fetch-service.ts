import type {
    NativeFetchRequest,
    NativeFetchResult,
    NativeFetchServiceInterface,
} from './types'

export type NativeFetch = (
    input: string,
    init: {
        method: string
        headers: Record<string, string>
        body?: string
    },
) => Promise<{
    status: number
    statusText: string
    headers: {
        forEach(callback: (value: string, key: string) => void): void
    }
    text(): Promise<string>
}>

export class NativeFetchService implements NativeFetchServiceInterface {
    constructor(private readonly fetch: NativeFetch) {}

    async request(request: NativeFetchRequest): Promise<NativeFetchResult> {
        const response = await this.fetch(request.url, {
            method: request.method,
            headers: request.headers,
            body: request.body,
        })
        const body = await response.text()
        const headers: Record<string, string> = {}
        response.headers.forEach((value, key) => {
            headers[key] = value
        })
        return {
            status: response.status,
            statusText: response.statusText,
            headers,
            body: body.length > 0 ? body : null,
        }
    }
}
