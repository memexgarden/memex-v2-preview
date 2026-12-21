import type { LatexRenderOptions } from './types'

export const MEMEX_LATEX_RENDER_REQUEST = 'MEMEX_LATEX_RENDER_REQUEST'
export const MEMEX_OFFSCREEN_LATEX_RENDER = 'MEMEX_OFFSCREEN_LATEX_RENDER'

export type LatexRenderRequestMessage = {
    type: typeof MEMEX_LATEX_RENDER_REQUEST
    requestId: string
    latex: string
    options: LatexRenderOptions
}

export type OffscreenLatexRenderMessage = {
    type: typeof MEMEX_OFFSCREEN_LATEX_RENDER
    requestId: string
    latex: string
    options: LatexRenderOptions
}

export type LatexRenderResponseMessage =
    | {
          type: 'MEMEX_LATEX_RENDER_RESPONSE'
          requestId: string
          html: string
      }
    | {
          type: 'MEMEX_LATEX_RENDER_ERROR'
          requestId: string
          error: string
      }
