import {
    MEMEX_LATEX_RENDER_REQUEST,
    MEMEX_OFFSCREEN_LATEX_RENDER,
    type LatexRenderRequestMessage,
    type LatexRenderResponseMessage,
} from '@/utils/latex-renderer/extension-messages'
import { ensureExtensionOffscreenRuntime } from '@/features/offscreen-runtime'
import type { OffscreenDocumentServiceInterface } from '@/features/offscreen-runtime/types'

function renderLatexInOffscreenDocument(
    message: LatexRenderRequestMessage,
): Promise<LatexRenderResponseMessage> {
    return new Promise((resolve) => {
        const sendMessage = chrome.runtime.sendMessage as (
            message: {
                type: typeof MEMEX_OFFSCREEN_LATEX_RENDER
                requestId: string
                latex: string
                options: LatexRenderRequestMessage['options']
            },
            responseCallback: (
                response: LatexRenderResponseMessage | undefined,
            ) => void,
        ) => void

        sendMessage(
            {
                type: MEMEX_OFFSCREEN_LATEX_RENDER,
                requestId: message.requestId,
                latex: message.latex,
                options: message.options,
            },
            (response: LatexRenderResponseMessage | undefined) => {
                if (chrome.runtime.lastError) {
                    resolve({
                        type: 'MEMEX_LATEX_RENDER_ERROR',
                        requestId: message.requestId,
                        error:
                            chrome.runtime.lastError.message ??
                            'Failed to message offscreen LaTeX document',
                    })
                    return
                }

                resolve(
                    response ?? {
                        type: 'MEMEX_LATEX_RENDER_ERROR',
                        requestId: message.requestId,
                        error: 'Offscreen LaTeX document returned no response',
                    },
                )
            },
        )
    })
}

export function setupOffscreenLatexRenderer(
    offscreenDocuments: OffscreenDocumentServiceInterface,
) {
    chrome.runtime.onMessage.addListener(
        (
            message: LatexRenderRequestMessage,
            _sender,
            sendResponse: (response: LatexRenderResponseMessage) => void,
        ) => {
            if (message?.type !== MEMEX_LATEX_RENDER_REQUEST) {
                return false
            }

            void (async () => {
                try {
                    await ensureExtensionOffscreenRuntime(offscreenDocuments)

                    sendResponse(await renderLatexInOffscreenDocument(message))
                } catch (error) {
                    sendResponse({
                        type: 'MEMEX_LATEX_RENDER_ERROR',
                        requestId: message.requestId,
                        error:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    })
                }
            })()

            return true
        },
    )
}
