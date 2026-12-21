export interface SvgRendererServiceInterface {
    fetchSvg(url: string, signal: AbortSignal): Promise<string>
}
