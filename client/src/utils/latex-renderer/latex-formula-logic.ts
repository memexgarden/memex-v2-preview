import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { ExtUIContextType } from '@/ui-scripts/types'
// The alias picks the renderer of the build: KaTeX loaded on first use, or
// the offscreen document in the extension.
import { createLatexRenderer } from '@/utils/latex-renderer'
import type { LatexRenderer, LatexRenderOptions } from './types'

let sharedLatexRenderer: LatexRenderer | null = null

/** One renderer for all formulas, so KaTeX loads once and shares its cache. */
const getSharedLatexRenderer = (): LatexRenderer =>
    (sharedLatexRenderer ??= createLatexRenderer())

type LatexFormulaInputs = { latex: string; displayMode: boolean }

type LatexFormulaDependencies = Pick<ExtUIContextType, 'bgModules'> & {
    options: Omit<LatexRenderOptions, 'displayMode'>
    initialInputs: LatexFormulaInputs
}

type LatexFormulaState = {
    /** The rendered markup, or null while the renderer loads or failed. */
    html: string | null
    renderFailed: boolean
    preloadState: TaskState
    preloadError: string | null
}

const renderFormula = (
    latexRenderer: LatexRenderer,
    { latex, displayMode }: LatexFormulaInputs,
    options: LatexFormulaDependencies['options'],
): Pick<LatexFormulaState, 'html' | 'renderFailed'> => {
    try {
        return {
            html: latexRenderer.renderLatexToString(latex, {
                ...options,
                displayMode,
            }),
            renderFailed: false,
        }
    } catch {
        return { html: null, renderFailed: true }
    }
}

/**
 * The markup of one LaTeX formula. It renders again when the renderer
 * finishes loading, so the formula shows its source until then.
 */
export class LatexFormulaLogic extends Logic<
    LatexFormulaDependencies,
    LatexFormulaState
> {
    private readonly latexRenderer = getSharedLatexRenderer()

    constructor(deps: LatexFormulaDependencies) {
        super({
            deps,
            initialState: {
                ...renderFormula(
                    getSharedLatexRenderer(),
                    deps.initialInputs,
                    deps.options,
                ),
                preloadState: 'pristine',
                preloadError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(
            this.latexRenderer.subscribeToLatexRenderer(() =>
                this.updateFormula(),
            ),
        )
        if (this.state.html != null) {
            return
        }
        // The offscreen renderer starts its request on the first render call.
        this.updateFormula()
        if (this.latexRenderer.isLatexRendererReady()) {
            return
        }
        void this.executeTask('preload', async () => {
            try {
                await this.latexRenderer.preloadLatexRenderer()
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'Load LaTeX renderer',
                        errorClass: 'red',
                    },
                })
                throw error
            }
            if (this.signal.aborted) return
            this.updateFormula()
        })
    }

    protected onInputsChange(): void {
        this.updateFormula()
    }

    private updateFormula(): void {
        this.setState(
            renderFormula(
                this.latexRenderer,
                this.currentInputs,
                this.deps.options,
            ),
        )
    }
}
