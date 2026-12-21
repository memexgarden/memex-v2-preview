import { renderToString } from 'katex'
import type { LatexRenderer } from './types'

export const isLatexRendererReady: LatexRenderer['isLatexRendererReady'] = () =>
    true

export const preloadLatexRenderer: LatexRenderer['preloadLatexRenderer'] =
    async () => {}

export const renderLatexToString: LatexRenderer['renderLatexToString'] = (
    latex,
    options,
) => renderToString(latex, options)

export const subscribeToLatexRenderer: LatexRenderer['subscribeToLatexRenderer'] =
    () => () => {}

export function createLatexRenderer(): LatexRenderer {
    return {
        isLatexRendererReady,
        preloadLatexRenderer,
        renderLatexToString,
        subscribeToLatexRenderer,
    }
}
