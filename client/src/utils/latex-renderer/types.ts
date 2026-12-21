import type { KatexOptions } from 'katex'

export type LatexRenderOptions = Pick<
    KatexOptions,
    'displayMode' | 'output' | 'strict' | 'throwOnError'
>

export type LatexRendererSubscriber = () => void

export interface LatexRenderer {
    isLatexRendererReady: () => boolean
    preloadLatexRenderer: () => Promise<void>
    renderLatexToString: (
        latex: string,
        options: LatexRenderOptions,
    ) => string | null
    subscribeToLatexRenderer: (
        subscriber: LatexRendererSubscriber,
    ) => () => void
}
