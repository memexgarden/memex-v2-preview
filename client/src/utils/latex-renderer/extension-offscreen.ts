import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { LatexRenderer, LatexRendererSubscriber } from './types'
import {
    MEMEX_LATEX_RENDER_REQUEST,
    type LatexRenderRequestMessage,
    type LatexRenderResponseMessage,
} from './extension-messages'

type SendLatexRenderMessage = (
    message: LatexRenderRequestMessage,
    responseCallback: (
        response: LatexRenderResponseMessage | undefined,
    ) => void,
) => void

type ChromeRuntimeWithLastError = typeof chrome.runtime & {
    readonly lastError?: { message: string }
}

export interface LatexOffscreenServiceInterface {
    isAvailable(): boolean
    renderLatex(
        request: LatexRenderRequestMessage,
    ): Promise<LatexRenderResponseMessage | undefined>
}

export class LatexOffscreenService implements LatexOffscreenServiceInterface {
    isAvailable(): boolean {
        return (
            typeof chrome !== 'undefined' &&
            typeof chrome.runtime?.sendMessage === 'function'
        )
    }

    renderLatex(
        request: LatexRenderRequestMessage,
    ): Promise<LatexRenderResponseMessage | undefined> {
        if (!this.isAvailable()) {
            throw new Error('Chrome runtime messaging is unavailable')
        }

        return new Promise((resolve, reject) => {
            const sendMessage = chrome.runtime
                .sendMessage as SendLatexRenderMessage

            sendMessage(request, (response) => {
                const lastError = (chrome.runtime as ChromeRuntimeWithLastError)
                    .lastError
                if (lastError) {
                    reject(new Error(lastError.message))
                    return
                }

                resolve(response)
            })
        })
    }
}

export interface LatexRendererLogicDependencies {
    logger: LoggerServiceInterface
    offscreenService: LatexOffscreenServiceInterface
}

export interface LatexRendererLogicState {}

export class LatexRendererLogic
    extends Logic<LatexRendererLogicDependencies, LatexRendererLogicState>
    implements LatexRenderer
{
    private readonly htmlCache = new Map<string, string>()
    private readonly pendingKeys = new Set<string>()
    private readonly subscribers = new Set<LatexRendererSubscriber>()
    private requestCounter = 0

    constructor(deps: LatexRendererLogicDependencies) {
        super({ deps, initialState: {} })
    }

    isLatexRendererReady: LatexRenderer['isLatexRendererReady'] = () => true

    preloadLatexRenderer: LatexRenderer['preloadLatexRenderer'] = async () => {}

    renderLatexToString: LatexRenderer['renderLatexToString'] = (
        latex,
        options,
    ) => {
        const cacheKey = this.getCacheKey(latex, options)
        const cachedHtml = this.htmlCache.get(cacheKey)

        if (cachedHtml != null) {
            return cachedHtml
        }

        this.requestLatexRender(latex, options, cacheKey)
        return null
    }

    subscribeToLatexRenderer: LatexRenderer['subscribeToLatexRenderer'] = (
        subscriber,
    ) => {
        this.subscribers.add(subscriber)

        return () => {
            this.subscribers.delete(subscriber)
        }
    }

    private getCacheKey(
        latex: string,
        options: Parameters<LatexRenderer['renderLatexToString']>[1],
    ): string {
        return JSON.stringify([latex, options])
    }

    private notifySubscribers(): void {
        for (const subscriber of this.subscribers) {
            subscriber()
        }
    }

    private requestLatexRender(
        latex: string,
        options: Parameters<LatexRenderer['renderLatexToString']>[1],
        cacheKey: string,
    ): void {
        if (
            this.pendingKeys.has(cacheKey) ||
            !this.deps.offscreenService.isAvailable()
        ) {
            return
        }

        this.pendingKeys.add(cacheKey)
        const requestId = `latex-${Date.now()}-${this.requestCounter++}`

        void this.deps.offscreenService
            .renderLatex({
                type: MEMEX_LATEX_RENDER_REQUEST,
                requestId,
                latex,
                options,
            })
            .then((response) => {
                if (this.signal.aborted) {
                    return
                }
                if (response?.type === 'MEMEX_LATEX_RENDER_RESPONSE') {
                    this.htmlCache.set(cacheKey, response.html)
                    this.notifySubscribers()
                    return
                }

                if (response?.type === 'MEMEX_LATEX_RENDER_ERROR') {
                    this.deps.logger.warn('Offscreen LaTeX render failed', {
                        error: response.error,
                    })
                }
            })
            .catch((error) => {
                if (this.signal.aborted) {
                    return
                }
                this.deps.logger.warn(
                    'Failed to render LaTeX in offscreen document',
                    { error },
                )
            })
            .finally(() => {
                this.pendingKeys.delete(cacheKey)
            })
    }
}

export function createLatexRenderer(): LatexRenderer {
    return new LatexRendererLogic({
        logger: new ConsoleLoggerService({ minLevel: 'debug' }),
        offscreenService: new LatexOffscreenService(),
    })
}
