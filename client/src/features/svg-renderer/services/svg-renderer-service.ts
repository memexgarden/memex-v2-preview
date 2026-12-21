import type { SvgRendererServiceInterface } from './types'

export class SvgRendererService implements SvgRendererServiceInterface {
    async fetchSvg(url: string, signal: AbortSignal): Promise<string> {
        const response = await fetch(url, { signal })
        if (!response.ok) {
            throw new Error(`Failed to load SVG: ${response.statusText}`)
        }

        return response.text()
    }
}
