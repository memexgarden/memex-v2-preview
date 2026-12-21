import { Extension, InputRule, mergeAttributes, Node } from '@tiptap/core'
import { createLatexRenderer } from '@/utils/latex-renderer'
import type {
    LatexRenderer,
    LatexRenderOptions,
} from '@/utils/latex-renderer/types'

type MathematicsOptions = {
    katexOptions?: LatexRenderOptions
}

type MathNodeOptions = MathematicsOptions & {
    latexRenderer?: LatexRenderer
}

type MathematicsStorage = {
    latexRenderer: LatexRenderer
}

function createMathNodeView(params: {
    latex: string
    displayMode: boolean
    type: 'block-math' | 'inline-math'
    options?: LatexRenderOptions
    latexRenderer: LatexRenderer
}) {
    const wrapper = document.createElement(params.displayMode ? 'div' : 'span')
    const innerWrapper = document.createElement(
        params.displayMode ? 'div' : 'span',
    )

    wrapper.className = 'tiptap-mathematics-render'
    wrapper.dataset.type = params.type
    wrapper.setAttribute('data-latex', params.latex)
    innerWrapper.className = params.displayMode
        ? 'block-math-inner'
        : 'inline-math-inner'
    wrapper.appendChild(innerWrapper)

    const renderMath = () => {
        const html = params.latexRenderer.renderLatexToString(params.latex, {
            ...params.options,
            displayMode: params.displayMode,
        })

        if (html == null) {
            innerWrapper.textContent = params.latex
            return
        }

        innerWrapper.innerHTML = html
    }

    const unsubscribe =
        params.latexRenderer.subscribeToLatexRenderer(renderMath)
    renderMath()
    void params.latexRenderer.preloadLatexRenderer()

    return {
        dom: wrapper,
        destroy: unsubscribe,
    }
}

const BlockMath = Node.create<MathNodeOptions>({
    name: 'blockMath',
    group: 'block',
    atom: true,

    addOptions() {
        return {
            katexOptions: undefined,
        }
    },

    addAttributes() {
        return {
            latex: {
                default: '',
                parseHTML: (element) => element.getAttribute('data-latex'),
                renderHTML: (attributes) => ({
                    'data-latex': attributes.latex,
                }),
            },
        }
    },

    parseHTML() {
        return [{ tag: 'div[data-type="block-math"]' }]
    },

    // The rule of `@tiptap/extension-mathematics`: `$$$latex$$$` alone in a
    // paragraph becomes block math.
    addInputRules() {
        return [
            new InputRule({
                find: /^\$\$\$([^$]+)\$\$\$$/,
                handler: ({ state, range, match }) => {
                    const [, latex] = match
                    const $from = state.doc.resolve(range.from)
                    const consumesHostTextblock =
                        $from.depth > 0 &&
                        $from.parent.isTextblock &&
                        range.from === $from.start() &&
                        range.to === $from.end()
                    const canReplaceHostTextblock =
                        consumesHostTextblock &&
                        $from
                            .node(-1)
                            .canReplaceWith(
                                $from.index(-1),
                                $from.indexAfter(-1),
                                this.type,
                            )
                    const replacementRange = canReplaceHostTextblock
                        ? { from: $from.before(), to: $from.after() }
                        : range

                    state.tr.replaceWith(
                        replacementRange.from,
                        replacementRange.to,
                        this.type.create({ latex }),
                    )
                },
            }),
        ]
    },

    renderHTML({ HTMLAttributes }) {
        return [
            'div',
            mergeAttributes(HTMLAttributes, { 'data-type': 'block-math' }),
        ]
    },

    addNodeView() {
        const latexRenderer = this.options.latexRenderer
        if (!latexRenderer) {
            throw new Error('Block math requires an injected LaTeX renderer')
        }

        return ({ node }) =>
            createMathNodeView({
                latex: String(node.attrs.latex ?? ''),
                displayMode: true,
                type: 'block-math',
                options: this.options.katexOptions,
                latexRenderer,
            })
    },
})

const InlineMath = Node.create<MathNodeOptions>({
    name: 'inlineMath',
    group: 'inline',
    inline: true,
    atom: true,

    addOptions() {
        return {
            katexOptions: undefined,
        }
    },

    addAttributes() {
        return {
            latex: {
                default: '',
                parseHTML: (element) => element.getAttribute('data-latex'),
                renderHTML: (attributes) => ({
                    'data-latex': attributes.latex,
                }),
            },
        }
    },

    parseHTML() {
        return [{ tag: 'span[data-type="inline-math"]' }]
    },

    // The rule of `@tiptap/extension-mathematics`: `$$latex$$` becomes inline
    // math.
    addInputRules() {
        return [
            new InputRule({
                find: /(?<!\$)(\$\$([^$\n]+?)\$\$)(?!\$)/,
                handler: ({ state, range, match }) => {
                    state.tr.replaceWith(
                        range.from,
                        range.to,
                        this.type.create({ latex: match[2] }),
                    )
                },
            }),
        ]
    },

    renderHTML({ HTMLAttributes }) {
        return [
            'span',
            mergeAttributes(HTMLAttributes, { 'data-type': 'inline-math' }),
        ]
    },

    addNodeView() {
        const latexRenderer = this.options.latexRenderer
        if (!latexRenderer) {
            throw new Error('Inline math requires an injected LaTeX renderer')
        }

        return ({ node }) =>
            createMathNodeView({
                latex: String(node.attrs.latex ?? ''),
                displayMode: false,
                type: 'inline-math',
                options: this.options.katexOptions,
                latexRenderer,
            })
    },
})

export const Mathematics = Extension.create<
    MathematicsOptions,
    MathematicsStorage
>({
    name: 'mathematics',

    addOptions() {
        return {
            katexOptions: undefined,
        }
    },

    addStorage() {
        return {
            latexRenderer: createLatexRenderer(),
        }
    },

    addExtensions() {
        return [
            BlockMath.configure({
                katexOptions: this.options.katexOptions,
                latexRenderer: this.storage.latexRenderer,
            }),
            InlineMath.configure({
                katexOptions: this.options.katexOptions,
                latexRenderer: this.storage.latexRenderer,
            }),
        ]
    },
})

export default Mathematics
