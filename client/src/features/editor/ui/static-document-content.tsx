import { getAttributesFromExtensions, splitExtensions } from '@tiptap/core'
import type {
    DOMOutputSpec,
    Mark,
    Node as ProseMirrorNode,
} from '@tiptap/pm/model'
import {
    domOutputSpecToReactElement,
    mapMarkExtensionToReactNode,
    mapNodeExtensionToReactNode,
    renderJSONContentToReactElement,
    type MarkProps,
    type NodeProps,
} from '@tiptap/static-renderer'
import { createContext, useContext, type ReactNode } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { useUIContext } from '@/ui-scripts/context-provider'
import { LatexFormulaLogic } from '@/utils/latex-renderer/latex-formula-logic'
import { MEMEX_KATEX_OPTIONS } from '../document-extensions'
import {
    getStaticDocumentSchema,
    type StaticDocument,
} from '../static-document'
import { MemexImageView } from './image-node'
import {
    BlockMentionDispatcher,
    InlineMentionDispatcher,
    InlineUserLabel,
} from './nodes'

type StaticChildren = ReactNode | ReactNode[]
type StaticNodeProps = NodeProps<ProseMirrorNode, StaticChildren>
type StaticMarkProps = MarkProps<Mark, StaticChildren, ProseMirrorNode>
type StaticNodeView = (props: StaticNodeProps) => ReactNode
type StaticMarkView = (props: StaticMarkProps) => ReactNode

const StaticDocumentContext = createContext<StaticDocument | null>(null)

type StaticSearchHighlight = { pattern: RegExp; literal: boolean }

const StaticSearchHighlightContext =
    createContext<StaticSearchHighlight | null>(null)

const useStaticDocument = (): StaticDocument => {
    const staticDocument = useContext(StaticDocumentContext)
    if (staticDocument == null) {
        throw new Error(
            'Static node views must be rendered inside StaticDocumentContext',
        )
    }
    return staticDocument
}

const ignoreDeleteNode = (): void => {}

// The node views below wrap their component like Tiptap's React node view
// renderer does, so the editor's styles reach them the same way.
const StaticInlineReference = ({ node }: StaticNodeProps) => {
    const staticDocument = useStaticDocument()
    return (
        <span
            className="react-renderer node-memex-inline-reference"
            contentEditable={false}
        >
            <InlineMentionDispatcher
                node={node}
                editor={staticDocument.editor}
                getPos={() => staticDocument.getPosition(node)}
                deleteNode={ignoreDeleteNode}
            />
        </span>
    )
}

const StaticBlockReference = ({ node }: StaticNodeProps) => {
    const staticDocument = useStaticDocument()
    return (
        <div
            className="react-renderer node-memex-block-reference"
            contentEditable={false}
        >
            <BlockMentionDispatcher
                node={node}
                editor={staticDocument.editor}
                getPos={() => staticDocument.getPosition(node)}
                deleteNode={ignoreDeleteNode}
            />
        </div>
    )
}

const StaticInlineUser = ({ node }: StaticNodeProps) => (
    <span
        className="react-renderer node-memex-inline-user"
        contentEditable={false}
    >
        <InlineUserLabel node={node} />
    </span>
)

const StaticImage = ({ node }: StaticNodeProps) => (
    <div className="react-renderer node-image" contentEditable={false}>
        <MemexImageView node={node} />
    </div>
)

const getLatex = (node: ProseMirrorNode): string =>
    typeof node.attrs.latex === 'string' ? node.attrs.latex : ''

/** KaTeX markup of `latex`, loaded on first use; null until then or on failure. */
const useLatexFormula = (latex: string, displayMode: boolean) => {
    const context = useUIContext()
    const { state } = useLogic({
        LogicClass: LatexFormulaLogic,
        deps: { bgModules: context.bgModules, options: MEMEX_KATEX_OPTIONS },
        inputs: { latex, displayMode },
    })
    return {
        html: state.html,
        failed: state.renderFailed || state.preloadState === 'error',
    }
}

// Maths renders like the node views of `@tiptap/extension-mathematics`,
// which show the source when KaTeX fails. The source also shows while KaTeX
// loads.
const StaticInlineMath = ({ node }: StaticNodeProps) => {
    const latex = getLatex(node)
    const { html, failed } = useLatexFormula(latex, false)
    return html == null ? (
        <span
            className={
                failed
                    ? 'tiptap-mathematics-render inline-math-error'
                    : 'tiptap-mathematics-render'
            }
            data-type="inline-math"
            data-latex={latex}
        >
            {latex}
        </span>
    ) : (
        <span
            className="tiptap-mathematics-render"
            data-type="inline-math"
            data-latex={latex}
            dangerouslySetInnerHTML={{ __html: html }}
        />
    )
}

const StaticBlockMath = ({ node }: StaticNodeProps) => {
    const latex = getLatex(node)
    const { html, failed } = useLatexFormula(latex, true)
    return html == null ? (
        <div
            className={
                failed
                    ? 'tiptap-mathematics-render block-math-error'
                    : 'tiptap-mathematics-render'
            }
            data-type="block-math"
            data-latex={latex}
        >
            {latex}
        </div>
    ) : (
        <div
            className="tiptap-mathematics-render"
            data-type="block-math"
            data-latex={latex}
        >
            <div
                className="block-math-inner"
                dangerouslySetInnerHTML={{ __html: html }}
            />
        </div>
    )
}

// A read-only editor puts a checked state back when it is clicked; a
// read-only controlled checkbox does the same.
const StaticTaskItem = ({ node, children }: StaticNodeProps) => {
    const isChecked = node.attrs.checked === true
    return (
        <li data-checked={isChecked} data-type="taskItem">
            <label
                aria-label={isChecked ? 'Completed task' : 'Incomplete task'}
            >
                <input type="checkbox" checked={isChecked} readOnly />
                <span />
            </label>
            <div>{children}</div>
        </li>
    )
}

/** Text with the search terms marked like the editor's search decorations. */
const StaticText = ({ node }: StaticNodeProps) => {
    const highlight = useContext(StaticSearchHighlightContext)
    const text = node.text ?? ''
    if (highlight == null) {
        return text
    }
    // The pattern's one capture group puts each match at an odd index.
    return text.split(highlight.pattern).map((part, index) =>
        index % 2 === 1 ? (
            <span
                key={index}
                className="search-highlight"
                data-chat-search-match={highlight.literal ? '' : undefined}
            >
                {part}
            </span>
        ) : (
            part
        ),
    )
}

const StaticDoc = ({ children }: StaticNodeProps) => <>{children}</>

// HTML attributes that `renderHTML` writes, by the name React expects.
const REACT_ATTRIBUTE_NAMES: Record<string, string> = {
    colspan: 'colSpan',
    rowspan: 'rowSpan',
}

const withReactAttributeName = (part: unknown): unknown => {
    if (Array.isArray(part)) {
        const [tag, ...rest]: unknown[] = part
        return [tag, ...rest.map(withReactAttributeName)]
    }
    if (part == null || typeof part !== 'object') {
        return part
    }
    return Object.fromEntries(
        Object.entries(part).map(([name, value]) => [
            REACT_ATTRIBUTE_NAMES[name] ?? name,
            value,
        ]),
    )
}

const withReactAttributeNames = (spec: DOMOutputSpec): DOMOutputSpec => {
    if (typeof spec === 'string' || !Array.isArray(spec)) {
        return spec
    }
    const tag: string = spec[0]
    const rest: unknown[] = spec.slice(1)
    const renamed: [string, ...unknown[]] = [
        tag,
        ...rest.map(withReactAttributeName),
    ]
    return renamed
}

const domOutputSpecToStaticElement = (spec: DOMOutputSpec) =>
    domOutputSpecToReactElement(withReactAttributeNames(spec))

type StaticRenderer = {
    nodeMapping: Record<string, StaticNodeView>
    markMapping: Record<string, StaticMarkView>
}

let staticRenderer: StaticRenderer | null = null

/**
 * The node and mark views of static content, built on first use. React keeps
 * a rendered node only while its node view is the same function, so every
 * render uses these same functions.
 */
const getStaticRenderer = (): StaticRenderer => {
    if (staticRenderer != null) {
        return staticRenderer
    }
    const { extensions } = getStaticDocumentSchema()
    const extensionAttributes = getAttributesFromExtensions(extensions)
    const { nodeExtensions, markExtensions } = splitExtensions(extensions)
    const htmlNodeViews: Record<string, StaticNodeView> = Object.fromEntries(
        nodeExtensions.map((extension) =>
            mapNodeExtensionToReactNode<ReactNode>(
                domOutputSpecToStaticElement,
                extension,
                extensionAttributes,
            ),
        ),
    )
    const renderTable = htmlNodeViews.table
    // Tiptap's table node view puts the table in this wrapper.
    const StaticTable = (props: StaticNodeProps) => (
        <div className="tableWrapper">{renderTable?.(props)}</div>
    )
    staticRenderer = {
        nodeMapping: {
            ...htmlNodeViews,
            doc: StaticDoc,
            text: StaticText,
            table: StaticTable,
            taskItem: StaticTaskItem,
            image: StaticImage,
            inlineMath: StaticInlineMath,
            blockMath: StaticBlockMath,
            'memex-inline-reference': StaticInlineReference,
            'memex-block-reference': StaticBlockReference,
            'memex-inline-user': StaticInlineUser,
        },
        markMapping: Object.fromEntries(
            markExtensions.map((extension) =>
                mapMarkExtensionToReactNode<ReactNode>(
                    domOutputSpecToStaticElement,
                    extension,
                    extensionAttributes,
                ),
            ),
        ),
    }
    return staticRenderer
}

export const StaticDocumentContent = ({
    document,
    highlight,
}: {
    document: StaticDocument
    highlight: StaticSearchHighlight | null
}) => {
    const { nodeMapping, markMapping } = getStaticRenderer()
    return (
        <StaticDocumentContext.Provider value={document}>
            <StaticSearchHighlightContext.Provider value={highlight}>
                {renderJSONContentToReactElement<Mark, ProseMirrorNode>({
                    nodeMapping,
                    markMapping,
                })({ content: document.doc })}
            </StaticSearchHighlightContext.Provider>
        </StaticDocumentContext.Provider>
    )
}
