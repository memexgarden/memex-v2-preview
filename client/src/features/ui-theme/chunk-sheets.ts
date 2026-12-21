import type { ShadowRootCssEdit } from './shadow-root-css-edits'

/**
 * The utility classes of one output chunk, which the build
 * (`build-config/plugins/chunk-utilities.ts`) appends to the chunk's code as a
 * registration. The foundation stylesheet (theme tokens, reset, fonts) does
 * not carry utilities; every chunk brings the ones its own modules use.
 */
export type UiChunkSheet =
    | {
          /** Shadow-root builds embed the sheet in the chunk. */
          css: string
          propertyDeclarations: string[]
          documentCssEdits: ShadowRootCssEdit[][]
      }
    | {
          /** Document builds link the emitted stylesheet. */
          href: string
      }

export interface UiChunkSheetRegistry {
    sheets: UiChunkSheet[]
    listeners: ((sheet: UiChunkSheet) => void)[]
}

/** The `Symbol.for` key of the global registry; the build writes the same one. */
export const UI_CHUNK_SHEETS_KEY = 'memex.uiChunkSheets'

type RegistryHost = { [key: symbol]: UiChunkSheetRegistry | undefined }

/**
 * The registry lives on the global object because a chunk registers its sheet
 * before or after the module that applies sheets has run, in any order.
 */
export function getUiChunkSheetRegistry(): UiChunkSheetRegistry {
    const host = globalThis as unknown as RegistryHost
    const key = Symbol.for(UI_CHUNK_SHEETS_KEY)
    return (host[key] ??= { sheets: [], listeners: [] })
}
