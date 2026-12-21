import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type katex from 'katex'
import type { LatexRenderer, LatexRendererSubscriber } from './types'

type KatexModule = typeof katex

interface DynamicLatexServiceInterface {
    isReady(): boolean
    preload(): Promise<void>
    renderLatexToString(
        ...args: Parameters<LatexRenderer['renderLatexToString']>
    ): string | null
}

class DynamicLatexService implements DynamicLatexServiceInterface {
    private katexModule: KatexModule | null = null
    private loadPromise: Promise<void> | null = null

    isReady(): boolean {
        return this.katexModule != null
    }

    async preload(): Promise<void> {
        if (this.katexModule != null) {
            return
        }

        this.loadPromise ??= import('katex')
            .then((module) => {
                this.katexModule = module.default
            })
            .finally(() => {
                this.loadPromise = null
            })

        await this.loadPromise
    }

    renderLatexToString(
        latex: string,
        options: Parameters<LatexRenderer['renderLatexToString']>[1],
    ): string | null {
        return this.katexModule?.renderToString(latex, options) ?? null
    }
}

interface DynamicLatexRendererLogicDependencies {
    service: DynamicLatexServiceInterface
}

interface DynamicLatexRendererLogicState {
    preloadState: TaskState
    preloadError: string | null
}

export class DynamicLatexRendererLogic
    extends Logic<
        DynamicLatexRendererLogicDependencies,
        DynamicLatexRendererLogicState
    >
    implements LatexRenderer
{
    private readonly htmlCache = new Map<string, string>()
    private readonly subscribers = new Set<LatexRendererSubscriber>()
    private loadPromise: Promise<void> | null = null

    constructor(deps: DynamicLatexRendererLogicDependencies) {
        super({
            deps,
            initialState: { preloadState: 'pristine', preloadError: null },
        })
    }

    isLatexRendererReady: LatexRenderer['isLatexRendererReady'] = () =>
        this.deps.service.isReady()

    preloadLatexRenderer: LatexRenderer['preloadLatexRenderer'] = async () => {
        if (this.deps.service.isReady()) {
            return
        }

        this.loadPromise ??= this.executeTask('preload', async () => {
            await this.deps.service.preload()
            if (!this.signal.aborted) {
                this.notifySubscribers()
            }
        })
            .then(() => {
                if (this.state.preloadState === 'error') {
                    throw new Error(
                        this.state.preloadError ??
                            'Failed to load LaTeX renderer',
                    )
                }
            })
            .finally(() => {
                this.loadPromise = null
            })

        await this.loadPromise
    }

    renderLatexToString: LatexRenderer['renderLatexToString'] = (
        latex,
        options,
    ) => {
        const cacheKey = JSON.stringify([latex, options])
        const cachedHtml = this.htmlCache.get(cacheKey)
        if (cachedHtml != null) {
            return cachedHtml
        }

        const html = this.deps.service.renderLatexToString(latex, options)
        if (html != null) {
            this.htmlCache.set(cacheKey, html)
        }
        return html
    }

    subscribeToLatexRenderer: LatexRenderer['subscribeToLatexRenderer'] = (
        subscriber,
    ) => {
        this.subscribers.add(subscriber)

        return () => {
            this.subscribers.delete(subscriber)
        }
    }

    private notifySubscribers(): void {
        for (const subscriber of this.subscribers) {
            subscriber()
        }
    }
}

export function createLatexRenderer(): LatexRenderer {
    return new DynamicLatexRendererLogic({
        service: new DynamicLatexService(),
    })
}
