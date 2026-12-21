export interface HighlightProxyServiceInterface {
    fetchResource(url: string): Promise<Response>
    fetchFrameHtml(url: string, signal: AbortSignal): Promise<Response>
}
export class HighlightProxyService implements HighlightProxyServiceInterface {
    constructor(private readonly fetch: typeof globalThis.fetch) {}
    fetchResource(url: string): Promise<Response> {
        return this.fetch(url)
    }
    fetchFrameHtml(url: string, signal: AbortSignal): Promise<Response> {
        return this.fetch(url, {
            signal,
        })
    }
}
