import {
    Fragment,
    createContext,
    useContext,
    type ComponentProps,
    type ReactNode,
} from 'react'
import type { Components } from 'hast-util-to-jsx-runtime'
import type { Element } from 'hast'
import type { JSONContent } from '@tiptap/react'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { defaultUrlTransform } from 'react-markdown'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import {
    getSearchHighlightPattern,
    MemexReferenceChip,
} from '@/features/editor/ui'
import { ResolvedImage } from '@/features/image-support/ui/resolved-image'
import { useLogic } from '@/features/core/logic/use-logic'
import { useUIContext } from '@/ui-scripts/context-provider'
import { createMarkdownRenderer } from './markdown-renderer'
import { splitMarkdownBlocks } from './markdown-stream-blocks'
import {
    getCodeLanguage,
    handleMarkdownFragmentClick,
    hastText,
    rehypeHeadingIds,
} from './markdown-fragments'
import { rehypeChipPunctuation } from './markdown-chip-punctuation'
import {
    getMemexReferenceId,
    rehypeMarkdownSourcePositions,
    rehypeMemexReferences,
    rehypeSearchableText,
} from './markdown-plugins'
import { CodeBlockLogic } from './code-block-logic'
import { LatexFormulaLogic } from '@/utils/latex-renderer/latex-formula-logic'
import {
    MARKDOWN_HEADING_CLASS_NAME,
    MARKDOWN_LINK_CLASS_NAME,
    MARKDOWN_ROOT_CLASS_NAME,
    MARKDOWN_TABLE_CELL_CLASS_NAME,
    orderedListGutterStyle,
} from './markdown-presentation'
import { CheckIcon, CopyIcon, ExternalLinkIcon } from '@/features/icons'

type MarkdownContextValue = {
    counters: Record<string, number>
    referenceAttrs: Record<string, Record<string, unknown>>
    findQuery: string
    resolutionState: 'loading' | 'settled'
}
const MarkdownContext = createContext<MarkdownContextValue>({
    counters: {},
    referenceAttrs: {},
    findQuery: '',
    resolutionState: 'settled',
})

function MarkdownCodeBlock({
    source,
    language,
}: {
    source: string
    language: string
}) {
    const context = useUIContext()
    const { findQuery } = useContext(MarkdownContext)
    const { logic, state } = useLogic({
        LogicClass: CodeBlockLogic,
        deps: { bgModules: context.bgModules, services: context.services },
        inputs: { source },
    })
    return (
        <div
            className="my-2.5 min-w-0 overflow-hidden rounded-lg border border-border/70 bg-secondary text-start leading-snug dark:border-transparent dark:bg-input/32"
            data-language={language}
            data-wrap="false"
            dir="ltr"
        >
            <div className="flex select-none items-center justify-between gap-2 pb-0 pl-3 pr-1.5 pt-1.5 text-foreground/72">
                <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-mono text-xs">
                    {language || 'Code'}
                </span>
                <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={state.copied ? 'Code copied' : 'Copy code'}
                    onClick={() => void logic.copy()}
                    loading={state.copyState === 'running'}
                >
                    {state.copied ? (
                        <CheckIcon className="size-3" />
                    ) : (
                        <CopyIcon className="size-3" />
                    )}
                </Button>
            </div>
            <pre className="m-0 max-w-full overflow-x-auto rounded-none border-0 bg-transparent px-3.5 py-3 font-mono text-sm">
                <code className={language ? `language-${language}` : undefined}>
                    {highlightText(source, findQuery)}
                </code>
            </pre>
            {state.copyError ? (
                <p
                    role="alert"
                    className="px-3 pb-2 text-sm text-destructive-foreground"
                >
                    {state.copyError}
                </p>
            ) : null}
        </div>
    )
}

function highlightText(source: string, query: string): ReactNode {
    const pattern = getSearchHighlightPattern({ query, literal: true })
    if (!pattern) return source
    const parts: ReactNode[] = []
    let offset = 0
    for (const match of source.matchAll(pattern)) {
        const position = match.index
        parts.push(source.slice(offset, position))
        parts.push(
            <mark
                key={position}
                data-chat-search-match=""
                className="rounded-sm bg-warning/20 text-foreground"
            >
                {match[0]}
            </mark>,
        )
        offset = position + match[0].length
    }
    parts.push(source.slice(offset))
    return parts
}

const CHAT_LATEX_OPTIONS = {
    output: 'mathml',
    throwOnError: false,
} as const

function MarkdownMath({
    source,
    displayMode = false,
}: {
    source: string
    displayMode?: boolean
}) {
    const context = useUIContext()
    const { state } = useLogic({
        LogicClass: LatexFormulaLogic,
        deps: { bgModules: context.bgModules, options: CHAT_LATEX_OPTIONS },
        inputs: { latex: source, displayMode },
    })
    const className = displayMode
        ? 'my-2.5 block max-w-full overflow-x-auto font-normal not-italic'
        : 'font-normal not-italic'
    return state.html == null ? (
        <span data-markdown-math="" className={className}>
            {source}
        </span>
    ) : (
        <span
            data-markdown-math=""
            className={className}
            dangerouslySetInnerHTML={{ __html: state.html }}
        />
    )
}

function MarkdownInlineCode({
    children,
    className,
    node,
    ...props
}: ComponentProps<'code'> & { node?: Element }) {
    const { findQuery } = useContext(MarkdownContext)
    return className
        ?.split(' ')
        .some(
            (value) => value === 'math-inline' || value === 'math-display',
        ) ? (
        <MarkdownSpan node={node}>{children}</MarkdownSpan>
    ) : (
        <code
            {...props}
            className="rounded border border-transparent bg-foreground/10 px-1 py-0.5 font-mono text-xs text-foreground box-decoration-clone"
        >
            {typeof children === 'string'
                ? highlightText(children, findQuery)
                : children}
        </code>
    )
}

function MarkdownSpan({
    node,
    children,
    className,
    ...props
}: ComponentProps<'span'> & { node?: Element }) {
    const { findQuery } = useContext(MarkdownContext)
    const classes = Array.isArray(node?.properties.className)
        ? node.properties.className
        : []
    if (
        classes.some(
            (value) => value === 'math-inline' || value === 'math-display',
        ) &&
        node
    ) {
        return (
            <MarkdownMath
                source={hastText(node)}
                displayMode={classes.includes('math-display')}
            />
        )
    }
    if (
        node?.properties.dataMarkdownText &&
        findQuery &&
        typeof children === 'string'
    ) {
        return (
            <span {...props} className={className}>
                {highlightText(children, findQuery)}
            </span>
        )
    }
    return (
        <span {...props} className={className}>
            {children}
        </span>
    )
}

function MarkdownLink({
    href = '',
    children,
    node,
    ...props
}: ComponentProps<'a'> & { node?: Element }) {
    const context = useContext(MarkdownContext)
    const contentId = getMemexReferenceId(node)
    if (contentId != null) {
        const attrs = context.referenceAttrs[contentId]
        return (
            <MemexReferenceChip
                contentId={contentId}
                attrs={attrs}
                counter={context.counters[contentId]}
                block={attrs?.renderType === 'block'}
                resolutionState={context.resolutionState}
            />
        )
    }
    if (!href) return <span>{children}</span>
    if (href.startsWith('#'))
        return (
            <a
                {...props}
                href={href}
                onClick={(event) => handleMarkdownFragmentClick(event, href)}
                className={MARKDOWN_LINK_CLASS_NAME}
            >
                {children}
            </a>
        )
    return (
        <a
            {...props}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className={MARKDOWN_LINK_CLASS_NAME}
        >
            {children}
            <ExternalLinkIcon aria-hidden className="ml-0.5 inline size-3" />
        </a>
    )
}

function hasBlockReference(
    node: Element,
    referenceAttrs: MarkdownContextValue['referenceAttrs'],
): boolean {
    return node.children.some((child) => {
        if (child.type !== 'element') return false
        const contentId = getMemexReferenceId(child)
        return (
            (contentId != null &&
                referenceAttrs[contentId]?.renderType === 'block') ||
            hasBlockReference(child, referenceAttrs)
        )
    })
}

function MarkdownParagraph({
    node,
    children,
    ...props
}: ComponentProps<'p'> & { node?: Element }) {
    const { referenceAttrs } = useContext(MarkdownContext)
    return node && hasBlockReference(node, referenceAttrs) ? (
        <div {...props}>{children}</div>
    ) : (
        <p {...props}>{children}</p>
    )
}

function MarkdownOrderedList({
    node,
    start,
    style,
    ...props
}: ComponentProps<'ol'> & { node?: Element }) {
    const itemValues =
        node?.children.flatMap((child) =>
            child.type === 'element' && child.tagName === 'li'
                ? [child.properties.value]
                : [],
        ) ?? []
    const gutterStyle = orderedListGutterStyle(itemValues, start)
    return (
        <ol
            {...props}
            start={start}
            style={gutterStyle ? { ...style, ...gutterStyle } : style}
            className="my-2.5 list-decimal space-y-1 ps-6 *:marker:tabular-nums"
        />
    )
}

const components: Partial<Components> = {
    a: MarkdownLink,
    span: MarkdownSpan,
    pre: ({ node, children }) => {
        if (!node) return <pre>{children}</pre>
        const code = node.children.find(
            (child) => child.type === 'element' && child.tagName === 'code',
        )
        const classes =
            code?.type === 'element' ? code.properties.className : []
        const source = hastText(node).replace(/\n$/, '')
        return Array.isArray(classes) && classes.includes('math-display') ? (
            <MarkdownMath source={source} displayMode />
        ) : (
            <MarkdownCodeBlock
                source={source}
                language={getCodeLanguage(node)}
            />
        )
    },
    code: MarkdownInlineCode,
    div: ({ node, children, ...props }) =>
        Array.isArray(node?.properties.className) &&
        node.properties.className.includes('math-display') ? (
            <MarkdownSpan node={node}>{children}</MarkdownSpan>
        ) : (
            <div {...props}>{children}</div>
        ),
    img: ({ src, alt, title }) => (
        <ResolvedImage
            src={typeof src === 'string' ? src : undefined}
            alt={alt ?? ''}
            title={title}
            loading="lazy"
            className="inline-block h-auto max-w-full rounded-lg"
        />
    ),
    p: MarkdownParagraph,
    h1: ({ node: _node, ...props }) => (
        <h1 {...props} className={`${MARKDOWN_HEADING_CLASS_NAME} text-xl`} />
    ),
    h2: ({ node: _node, ...props }) => (
        <h2 {...props} className={`${MARKDOWN_HEADING_CLASS_NAME} text-lg`} />
    ),
    h3: ({ node: _node, ...props }) => (
        <h3 {...props} className={`${MARKDOWN_HEADING_CLASS_NAME} text-base`} />
    ),
    h4: ({ node: _node, ...props }) => (
        <h4 {...props} className={`${MARKDOWN_HEADING_CLASS_NAME} text-sm`} />
    ),
    h5: ({ node: _node, ...props }) => (
        <h5 {...props} className={`${MARKDOWN_HEADING_CLASS_NAME} text-sm`} />
    ),
    h6: ({ node: _node, ...props }) => (
        <h6
            {...props}
            className={cn(
                MARKDOWN_HEADING_CLASS_NAME,
                'text-sm text-muted-foreground',
            )}
        />
    ),
    ul: ({ node: _node, ...props }) => (
        <ul {...props} className="my-2.5 list-disc space-y-1 ps-6" />
    ),
    ol: MarkdownOrderedList,
    li: ({ node: _node, className, ...props }) => (
        <li
            {...props}
            className={cn(
                className,
                className?.split(' ').includes('task-list-item') && 'list-none',
            )}
        />
    ),
    blockquote: ({ node: _node, ...props }) => (
        <blockquote
            {...props}
            className="my-2.5 border-s-2 border-current/35 ps-3 text-inherit"
        />
    ),
    hr: ({ node: _node, ...props }) => (
        <hr {...props} className="border-border dark:border-muted-foreground" />
    ),
    table: ({ node: _node, ...props }) => (
        <div className="my-2.5 min-w-0 max-w-full">
            <ScrollArea scrollFade className="w-full max-w-full">
                <table
                    {...props}
                    className="w-full border-collapse text-sm wrap-normal break-normal"
                />
            </ScrollArea>
        </div>
    ),
    thead: ({ node: _node, ...props }) => <thead {...props} />,
    tbody: ({ node: _node, ...props }) => <tbody {...props} />,
    tr: ({ node: _node, ...props }) => <tr {...props} />,
    th: ({ node: _node, ...props }) => (
        <th
            {...props}
            className={cn(MARKDOWN_TABLE_CELL_CLASS_NAME, 'py-2 font-semibold')}
        />
    ),
    td: ({ node: _node, ...props }) => (
        <td {...props} className={MARKDOWN_TABLE_CELL_CLASS_NAME} />
    ),
    input: ({ checked }) => (
        <input
            type="checkbox"
            checked={checked === true}
            disabled
            aria-label={checked ? 'Completed task' : 'Incomplete task'}
            className="mb-0.5 me-1.5 -ms-4 align-middle"
        />
    ),
}

const renderMarkdown = createMarkdownRenderer({
    remarkPlugins: [remarkGfm, remarkMath],
    rehypePlugins: [
        rehypeMemexReferences,
        rehypeHeadingIds,
        rehypeMarkdownSourcePositions,
        rehypeChipPunctuation,
        rehypeSearchableText,
    ],
    components,
    urlTransform: (url, key) => {
        if (
            key === 'src' &&
            /^(?:blob:|data:image\/(?:png|jpeg|gif|webp);base64,)/i.test(url)
        )
            return url
        return defaultUrlTransform(url)
    },
})

export function getMarkdownSearchSegments(text: string): string[] {
    return (splitMarkdownBlocks(text) ?? [text]).flatMap((block) =>
        renderMarkdown.searchText(block),
    )
}

export function getMessageReferenceAttrs(
    document: JSONContent,
): Record<string, Record<string, unknown>> {
    const attrs: Record<string, Record<string, unknown>> = {}
    const visit = (node: JSONContent): void => {
        if (
            node.type === 'memex-inline-reference' ||
            node.type === 'memex-block-reference' ||
            node.type === 'memex-reference'
        ) {
            const contentId = node.attrs?.contentId
            if (typeof contentId === 'string')
                attrs[contentId] = {
                    ...node.attrs,
                    renderType:
                        node.type === 'memex-block-reference'
                            ? 'block'
                            : 'inline',
                }
        }
        node.content?.forEach(visit)
    }
    visit(document)
    return attrs
}

function indexedMarkdownBlocks(text: string) {
    let offset = 0
    return (splitMarkdownBlocks(text) ?? [text]).map((block) => {
        const start = offset
        offset += block.length
        return { block, start }
    })
}

export function ChatMarkdown({
    text,
    content,
    counters = {},
    findQuery = '',
    streaming = false,
    citationSource,
}: {
    text: string
    content?: JSONContent
    counters?: Record<string, number>
    findQuery?: string
    streaming?: boolean
    citationSource?: number
}) {
    const blocks = indexedMarkdownBlocks(text)
    return (
        <MarkdownContext.Provider
            value={{
                counters,
                referenceAttrs: content
                    ? getMessageReferenceAttrs(content)
                    : {},
                findQuery: findQuery.trim(),
                resolutionState: streaming ? 'loading' : 'settled',
            }}
        >
            <div
                className={MARKDOWN_ROOT_CLASS_NAME}
                dir="auto"
                data-streaming={streaming || undefined}
                data-assistant-citation-source={citationSource}
            >
                {blocks.map(({ block, start }, index) => {
                    const element = renderMarkdown(block)
                    if (!streaming || index < blocks.length - 1)
                        renderMarkdown.remember(block, element)
                    return <Fragment key={start}>{element}</Fragment>
                })}
            </div>
        </MarkdownContext.Provider>
    )
}
