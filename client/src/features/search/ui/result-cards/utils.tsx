import './result-card-content.css'
import { Checkbox } from '@/features/core/ui/coss/checkbox'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    createElement,
    forwardRef,
    Fragment,
    type CSSProperties,
    type HTMLAttributes,
    type JSX,
    type ReactNode,
} from 'react'
import { marked, type Token, type Tokens } from 'marked'
import type { TwitterProfileBioLink } from '@app/common/features/page-interactions/types'

import { ResolvedImage } from '@/ui-scripts/ui-capabilities'
import { escapeInlineHtml, HighlightedText } from './highlighted-text'
import {
    getMarkdownListClass,
    INLINE_TEXT_LINKS_CLASS,
    MARKDOWN_HEADING_CLASS,
    TextLink,
} from './utils/markdown-elements'

export { HighlightedText }

const markdownTokenCache = new Map<string, Token[]>()

const trimCache = <T,>(cache: Map<string, T>, maxSize: number) => {
    if (cache.size <= maxSize) {
        return
    }

    const oldestKey = cache.keys().next().value
    if (oldestKey != null) {
        cache.delete(oldestKey)
    }
}
export const getMarkdownTokens = (text: string): Token[] => {
    const cachedTokens = markdownTokenCache.get(text)
    if (cachedTokens) {
        return cachedTokens
    }

    const tokens = marked.lexer(text, {
        gfm: true,
    })
    markdownTokenCache.set(text, tokens)
    trimCache(markdownTokenCache, 100)
    return tokens
}
type MarkdownContentProps = {
    text?: string | null
    query: string
    preserveLineBreaks?: boolean
    urlMappings?: TwitterProfileBioLink[]
    displayLinksWithoutProtocol?: boolean
    autoLinkTwitterMentions?: boolean
    compactH1?: boolean
    hideLeadingImage?: boolean
    hideImages?: boolean
    roundImages?: boolean
    clampLines?: number
    flattenParagraphsForClamp?: boolean
    containerProps?: HTMLAttributes<HTMLDivElement> &
        Record<`data-${string}`, string | undefined>
}

export const MarkdownContent = forwardRef<HTMLDivElement, MarkdownContentProps>(
    (
        {
            text,
            query,
            preserveLineBreaks = false,
            urlMappings,
            displayLinksWithoutProtocol = false,
            autoLinkTwitterMentions = false,
            compactH1 = false,
            hideLeadingImage = false,
            hideImages = false,
            roundImages = false,
            clampLines,
            flattenParagraphsForClamp = false,
            containerProps,
        },
        ref,
    ) => {
        const safeText = typeof text === 'string' ? text : ''
        const normalizedText = preserveLineBreaks
            ? safeText.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n')
            : safeText
        const tokens = getMarkdownTokens(normalizedText)
        const visibleTokens =
            hideLeadingImage || hideImages
                ? removeLeadingImageToken(tokens)
                : tokens

        return (
            <div
                {...containerProps}
                ref={ref}
                className={cn(
                    'w-full wrap-anywhere break-words',
                    INLINE_TEXT_LINKS_CLASS,
                    preserveLineBreaks && 'whitespace-pre-line',
                    clampLines != null &&
                        'line-clamp-(--markdown-lines) max-h-(--markdown-max-height)',
                    containerProps?.className,
                )}
                style={
                    {
                        '--markdown-lines': clampLines,
                        '--markdown-max-height':
                            clampLines != null
                                ? `calc(${clampLines} * 1.7em + 0.35em)`
                                : undefined,
                        ...containerProps?.style,
                    } as CSSProperties
                }
            >
                {renderMarkdownTokens(visibleTokens, {
                    query,
                    urlMappings,
                    displayLinksWithoutProtocol,
                    autoLinkTwitterMentions,
                    hideImages,
                    roundImages,
                    flattenParagraphsForClamp:
                        flattenParagraphsForClamp && clampLines != null,
                })}
            </div>
        )
    },
)

MarkdownContent.displayName = 'MarkdownContent'

export const TWITTER_MENTION_PATTERN =
    /(^|[^/\w])@([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_])/g

type MarkdownRenderOptions = {
    query: string
    urlMappings?: TwitterProfileBioLink[]
    displayLinksWithoutProtocol?: boolean
    autoLinkTwitterMentions?: boolean
    hideImages?: boolean
    roundImages?: boolean
    renderLatex?: boolean
    flattenParagraphsForClamp?: boolean
}
function resolveMappedUrl(params: {
    href: string
    urlMappings?: TwitterProfileBioLink[]
}): string {
    const matchingLink = params.urlMappings?.find(
        (mapping) => mapping.short_url === params.href,
    )

    return matchingLink?.expanded_url ?? params.href
}
function stripUrlProtocol(url: string): string {
    return url.replace(/^https?:\/\//i, '')
}
function getRenderedLinkLabel(params: {
    resolvedHref: string
    plainText: string | null
    children: ReactNode
}): ReactNode {
    const childText = params.plainText

    if (childText?.startsWith('@')) {
        return params.children
    }

    return stripUrlProtocol(params.resolvedHref)
}
function getInlineTokenText(tokens?: Token[]): string | null {
    if (!tokens?.length) {
        return null
    }

    const text = tokens
        .map((token) => {
            if ('tokens' in token && Array.isArray(token.tokens)) {
                return getInlineTokenText(token.tokens) ?? ''
            }

            if (token.type === 'br') {
                return '\n'
            }

            if ('text' in token && typeof token.text === 'string') {
                return token.text
            }

            return ''
        })
        .join('')

    return text.length > 0 ? text : null
}
function renderMarkdownTokens(
    tokens: Token[],
    options: MarkdownRenderOptions,
    keyPrefix = 'markdown',
): ReactNode[] {
    const nodes: ReactNode[] = []

    for (let index = 0; index < tokens.length; index += 1) {
        nodes.push(
            ...renderBlockToken(
                tokens[index],
                options,
                `${keyPrefix}-${index}`,
            ),
        )
    }

    return nodes
}
function removeLeadingImageToken(tokens: Token[]): Token[] {
    const firstContentTokenIndex = tokens.findIndex(
        (token) => token.type !== 'space',
    )

    if (firstContentTokenIndex === -1) {
        return tokens
    }

    const firstContentToken = tokens[firstContentTokenIndex]
    if (!isStandaloneLeadingImageToken(firstContentToken)) {
        return tokens
    }

    return tokens.filter((_, index) => index !== firstContentTokenIndex)
}
function isStandaloneLeadingImageToken(token: Token): boolean {
    if (token.type === 'paragraph') {
        return isImageOnlyTokenGroup(getTokenChildren(token))
    }

    if (token.type === 'html') {
        return isStandaloneImageHtml(token.raw)
    }

    return false
}
function isImageOnlyTokenGroup(tokens: Token[]): boolean {
    const nonWhitespaceTokens = tokens.filter((token) => {
        if (
            (token.type === 'text' || token.type === 'escape') &&
            typeof token.text === 'string'
        ) {
            return token.text.trim().length > 0
        }

        return token.type !== 'space'
    })

    return (
        nonWhitespaceTokens.length === 1 &&
        (nonWhitespaceTokens[0]?.type === 'image' ||
            (nonWhitespaceTokens[0]?.type === 'html' &&
                isStandaloneImageHtml(nonWhitespaceTokens[0].raw)))
    )
}
function isStandaloneImageHtml(html: string): boolean {
    const trimmedHtml = html.trim()
    if (!trimmedHtml.length) {
        return false
    }

    if (typeof DOMParser === 'undefined') {
        return /^<img\b/i.test(trimmedHtml)
    }

    const parsed = new DOMParser().parseFromString(
        `<body>${trimmedHtml}</body>`,
        'text/html',
    )
    const firstElement = parsed.body.firstElementChild

    if (
        firstElement instanceof HTMLImageElement &&
        parsed.body.childElementCount === 1 &&
        parsed.body.textContent?.trim() === ''
    ) {
        return true
    }

    if (
        firstElement instanceof HTMLParagraphElement &&
        parsed.body.childElementCount === 1 &&
        firstElement.childElementCount === 1 &&
        firstElement.firstElementChild instanceof HTMLImageElement &&
        firstElement.textContent?.trim() === ''
    ) {
        return true
    }

    return false
}
function renderBlockToken(
    token: Token,
    options: MarkdownRenderOptions,
    key: string,
): ReactNode[] {
    switch (token.type) {
        case 'space':
            return []

        case 'paragraph':
            const paragraphChildren = renderInlineTokens(
                getTokenChildren(token),
                options,
                `${key}-inline`,
            )

            if (options.flattenParagraphsForClamp) {
                return paragraphChildren.length > 0
                    ? [
                          <Fragment key={key}>
                              {paragraphChildren}
                              {` `}
                          </Fragment>,
                      ]
                    : []
            }

            return paragraphChildren.length > 0
                ? [<p key={key}>{paragraphChildren}</p>]
                : []

        case 'heading': {
            const headingTag =
                `h${Math.min(Math.max(token.depth, 1), 6)}` as keyof JSX.IntrinsicElements

            return [
                createElement(
                    headingTag,
                    { key, className: MARKDOWN_HEADING_CLASS },
                    renderInlineTokens(
                        getTokenChildren(token),
                        options,
                        `${key}-inline`,
                    ),
                ),
            ]
        }

        case 'blockquote':
            return [
                <blockquote key={key}>
                    {renderMarkdownTokens(
                        getTokenChildren(token),
                        options,
                        `${key}-quote`,
                    )}
                </blockquote>,
            ]

        case 'list': {
            const ListTag = token.ordered ? 'ol' : 'ul'

            return [
                <ListTag
                    key={key}
                    className={getMarkdownListClass(token.ordered)}
                    {...(token.ordered &&
                    typeof token.start === 'number' &&
                    token.start > 1
                        ? { start: token.start }
                        : {})}
                >
                    {token.items.map((item: Tokens.ListItem, index: number) => (
                        <li key={`${key}-item-${index}`}>
                            {renderListItemTokens(
                                item.tokens,
                                options,
                                `${key}-item-${index}`,
                            )}
                        </li>
                    ))}
                </ListTag>,
            ]
        }

        case 'code':
            return [
                <pre key={key}>
                    <code>{token.text}</code>
                </pre>,
            ]

        case 'table':
            return [
                <table key={key}>
                    <thead>
                        <tr>
                            {token.header.map(
                                (cell: Tokens.TableCell, index: number) => (
                                    <th
                                        key={`${key}-head-${index}`}
                                        {...(cell.align != null
                                            ? { align: cell.align }
                                            : {})}
                                    >
                                        {renderInlineTokens(
                                            cell.tokens,
                                            options,
                                            `${key}-head-${index}-inline`,
                                        )}
                                    </th>
                                ),
                            )}
                        </tr>
                    </thead>
                    <tbody>
                        {token.rows.map(
                            (row: Tokens.TableCell[], rowIndex: number) => (
                                <tr key={`${key}-row-${rowIndex}`}>
                                    {row.map(
                                        (
                                            cell: Tokens.TableCell,
                                            cellIndex: number,
                                        ) => (
                                            <td
                                                key={`${key}-row-${rowIndex}-cell-${cellIndex}`}
                                                {...(cell.align != null
                                                    ? { align: cell.align }
                                                    : {})}
                                            >
                                                {renderInlineTokens(
                                                    cell.tokens,
                                                    options,
                                                    `${key}-row-${rowIndex}-cell-${cellIndex}-inline`,
                                                )}
                                            </td>
                                        ),
                                    )}
                                </tr>
                            ),
                        )}
                    </tbody>
                </table>,
            ]

        case 'hr':
            return [<hr key={key} />]

        case 'html':
            return renderHtmlFragment(
                token.text,
                options,
                key,
                options.autoLinkTwitterMentions === true,
            )

        default: {
            if ('tokens' in token && Array.isArray(token.tokens)) {
                return [
                    <p key={key}>
                        {renderInlineTokens(
                            getTokenChildren(token),
                            options,
                            `${key}-inline`,
                        )}
                    </p>,
                ]
            }

            if ('text' in token && typeof token.text === 'string') {
                return [
                    <p key={key}>
                        {renderTextFragments(token.text, options, key)}
                    </p>,
                ]
            }

            return []
        }
    }
}

function renderListItemTokens(
    tokens: Token[],
    options: MarkdownRenderOptions,
    keyPrefix: string,
): ReactNode[] {
    const nodes: ReactNode[] = []

    for (let index = 0; index < tokens.length; index += 1) {
        const token = tokens[index]
        const key = `${keyPrefix}-${index}`

        switch (token.type) {
            case 'checkbox':
                return [
                    <Checkbox
                        key={key}
                        onCheckedChange={() => undefined}
                        checked={token.checked}
                        disabled
                    />,
                ]

            case 'text':
                nodes.push(
                    ...(Array.isArray(token.tokens)
                        ? renderInlineTokens(token.tokens, options, key)
                        : renderTextFragments(token.text, options, key)),
                )
                continue

            case 'paragraph':
                const paragraphChildren = renderInlineTokens(
                    getTokenChildren(token),
                    options,
                    `${key}-inline`,
                )
                if (paragraphChildren.length > 0) {
                    nodes.push(<p key={key}>{paragraphChildren}</p>)
                }
                continue

            default:
                nodes.push(...renderBlockToken(token, options, key))
                continue
        }
    }

    return nodes
}

function renderInlineTokens(
    tokens: Token[],
    options: MarkdownRenderOptions,
    keyPrefix: string,
    allowMentionLinks = options.autoLinkTwitterMentions === true,
): ReactNode[] {
    const nodes: ReactNode[] = []

    for (let index = 0; index < tokens.length; index += 1) {
        const token = tokens[index]
        const key = `${keyPrefix}-${index}`

        if (token.type === 'html') {
            const mergedHtml = collectInlineHtmlFragment(tokens, index)

            if (mergedHtml != null) {
                nodes.push(
                    ...renderHtmlFragment(
                        mergedHtml.html,
                        options,
                        key,
                        allowMentionLinks,
                    ),
                )
                index = mergedHtml.endIndex
                continue
            }
        }

        switch (token.type) {
            case 'text':
                nodes.push(
                    ...(Array.isArray(token.tokens) && token.tokens.length > 0
                        ? renderInlineTokens(
                              token.tokens,
                              options,
                              key,
                              allowMentionLinks,
                          )
                        : renderTextFragments(
                              token.text,
                              options,
                              key,
                              allowMentionLinks,
                          )),
                )
                continue

            case 'escape':
                nodes.push(
                    ...renderTextFragments(
                        token.text,
                        options,
                        key,
                        allowMentionLinks,
                    ),
                )
                continue

            case 'strong':
                nodes.push(
                    <strong key={key}>
                        {renderInlineTokens(
                            getTokenChildren(token),
                            options,
                            `${key}-strong`,
                            allowMentionLinks,
                        )}
                    </strong>,
                )
                continue

            case 'em':
                nodes.push(
                    <em key={key}>
                        {renderInlineTokens(
                            getTokenChildren(token),
                            options,
                            `${key}-em`,
                            allowMentionLinks,
                        )}
                    </em>,
                )
                continue

            case 'del':
                nodes.push(
                    <del key={key}>
                        {renderInlineTokens(
                            getTokenChildren(token),
                            options,
                            `${key}-del`,
                            allowMentionLinks,
                        )}
                    </del>,
                )
                continue

            case 'codespan':
                nodes.push(
                    <code key={key}>
                        <HighlightedText
                            text={token.text}
                            query={options.query}
                        />
                    </code>,
                )
                continue

            case 'br':
                nodes.push(<br key={key} />)
                continue

            case 'link': {
                const resolvedHref = resolveMappedUrl({
                    href: token.href,
                    urlMappings: options.urlMappings,
                })

                const children = renderInlineTokens(
                    getTokenChildren(token),
                    options,
                    `${key}-link`,
                    false,
                )
                const plainText = getInlineTokenText(getTokenChildren(token))

                nodes.push(
                    <TextLink key={key} href={resolvedHref}>
                        {options.displayLinksWithoutProtocol
                            ? getRenderedLinkLabel({
                                  resolvedHref,
                                  plainText,
                                  children,
                              })
                            : children}
                    </TextLink>,
                )
                continue
            }

            case 'image':
                if (options.hideImages) {
                    continue
                }
                nodes.push(
                    <ResolvedImage
                        key={key}
                        src={token.href}
                        alt={token.text}
                        className={cn(
                            'max-w-full',
                            options.roundImages && 'block',
                        )}
                    />,
                )
                continue

            case 'checkbox':
                nodes.push(
                    <Checkbox
                        key={key}
                        onCheckedChange={() => undefined}
                        checked={token.checked}
                        disabled
                    />,
                )
                continue

            case 'html':
                nodes.push(
                    ...renderHtmlFragment(
                        token.text,
                        options,
                        key,
                        allowMentionLinks,
                    ),
                )
                continue

            default: {
                if ('tokens' in token && Array.isArray(token.tokens)) {
                    nodes.push(
                        ...renderInlineTokens(
                            token.tokens,
                            options,
                            key,
                            allowMentionLinks,
                        ),
                    )
                    continue
                }

                if ('text' in token && typeof token.text === 'string') {
                    nodes.push(
                        ...renderTextFragments(
                            token.text,
                            options,
                            key,
                            allowMentionLinks,
                        ),
                    )
                    continue
                }

                continue
            }
        }
    }

    return nodes
}

function collectInlineHtmlFragment(
    tokens: Token[],
    startIndex: number,
): { html: string; endIndex: number } | null {
    const firstToken = tokens[startIndex]

    if (firstToken?.type !== 'html' || firstToken.block) {
        return null
    }

    let html = firstToken.raw
    let depth = getInlineHtmlDepthDelta(firstToken.raw)

    if (depth === 0) {
        return { html, endIndex: startIndex }
    }

    for (let index = startIndex + 1; index < tokens.length; index += 1) {
        const token = tokens[index]

        if (token.type === 'html' && !token.block) {
            html += token.raw
            depth += getInlineHtmlDepthDelta(token.raw)

            if (depth <= 0) {
                return { html, endIndex: index }
            }

            continue
        }

        if (isInlineHtmlCompatibleToken(token)) {
            html += getRawInlineHtmlContent(token)
            continue
        }

        return null
    }

    return { html, endIndex: startIndex }
}

function getTokenChildren(token: { tokens?: Token[] }): Token[] {
    return Array.isArray(token.tokens) ? token.tokens : []
}

function isInlineHtmlCompatibleToken(
    token: Token,
): token is Tokens.Text | Tokens.Escape | Tokens.Codespan | Tokens.Br {
    return (
        token.type === 'text' ||
        token.type === 'escape' ||
        token.type === 'codespan' ||
        token.type === 'br'
    )
}

function getRawInlineHtmlContent(
    token: Tokens.Text | Tokens.Escape | Tokens.Codespan | Tokens.Br,
): string {
    switch (token.type) {
        case 'br':
            return '<br />'

        case 'codespan':
            return `<code>${escapeInlineHtml(token.text)}</code>`

        default:
            return escapeInlineHtml(token.text)
    }
}

function getInlineHtmlDepthDelta(raw: string): number {
    const trimmed = raw.trim()

    if (!trimmed.startsWith('<') || trimmed.startsWith('<!--')) {
        return 0
    }

    if (/^<\s*\//.test(trimmed)) {
        return -1
    }

    if (trimmed.endsWith('/>')) {
        return 0
    }

    const tagMatch = trimmed.match(/^<\s*([a-z0-9-]+)/i)
    const tagName = tagMatch?.[1]?.toLowerCase()

    if (
        tagName == null ||
        [
            'area',
            'base',
            'br',
            'col',
            'embed',
            'hr',
            'img',
            'input',
            'link',
            'meta',
            'param',
            'source',
            'track',
            'wbr',
        ].includes(tagName)
    ) {
        return 0
    }

    return 1
}

function renderTextFragments(
    text: string,
    options: MarkdownRenderOptions,
    keyPrefix: string,
    allowMentionLinks = options.autoLinkTwitterMentions === true,
): ReactNode[] {
    if (!text) {
        return []
    }

    if (!allowMentionLinks) {
        return [
            <HighlightedText
                key={keyPrefix}
                text={text}
                query={options.query}
                renderLatex={options.renderLatex}
            />,
        ]
    }

    const nodes: ReactNode[] = []
    let lastIndex = 0

    for (const match of text.matchAll(TWITTER_MENTION_PATTERN)) {
        const leadingText = match[1] ?? ''
        const username = match[2]
        const matchIndex = match.index ?? 0
        const mentionStart = matchIndex + leadingText.length

        if (matchIndex > lastIndex) {
            nodes.push(
                <HighlightedText
                    key={`${keyPrefix}-text-${lastIndex}`}
                    text={text.slice(lastIndex, matchIndex)}
                    query={options.query}
                    renderLatex={options.renderLatex}
                />,
            )
        }

        if (leadingText) {
            nodes.push(
                <HighlightedText
                    key={`${keyPrefix}-leading-${mentionStart}`}
                    text={leadingText}
                    query={options.query}
                    renderLatex={options.renderLatex}
                />,
            )
        }

        nodes.push(
            <TextLink
                key={`${keyPrefix}-mention-${mentionStart}`}
                href={`https://x.com/${username}`}
            >
                <HighlightedText
                    text={`@${username}`}
                    query={options.query}
                    renderLatex={options.renderLatex}
                />
            </TextLink>,
        )

        lastIndex = mentionStart + `@${username}`.length
    }

    if (lastIndex < text.length) {
        nodes.push(
            <HighlightedText
                key={`${keyPrefix}-tail-${lastIndex}`}
                text={text.slice(lastIndex)}
                query={options.query}
                renderLatex={options.renderLatex}
            />,
        )
    }

    return nodes.length > 0
        ? nodes
        : [
              <HighlightedText
                  key={keyPrefix}
                  text={text}
                  query={options.query}
                  renderLatex={options.renderLatex}
              />,
          ]
}

function renderHtmlFragment(
    html: string,
    options: MarkdownRenderOptions,
    keyPrefix: string,
    allowMentionLinks: boolean,
): ReactNode[] {
    if (!html.trim()) {
        return []
    }

    if (typeof DOMParser === 'undefined') {
        return renderTextFragments(html, options, keyPrefix, allowMentionLinks)
    }

    const parsed = new DOMParser().parseFromString(
        `<body>${html}</body>`,
        'text/html',
    )

    return Array.from(parsed.body.childNodes).flatMap((node, index) =>
        renderHtmlNode(
            node,
            options,
            `${keyPrefix}-${index}`,
            allowMentionLinks,
        ),
    )
}

function renderHtmlNode(
    node: ChildNode,
    options: MarkdownRenderOptions,
    key: string,
    allowMentionLinks: boolean,
): ReactNode[] {
    if (node.nodeType === Node.TEXT_NODE) {
        return renderTextFragments(
            node.textContent ?? '',
            options,
            key,
            allowMentionLinks,
        )
    }

    if (!(node instanceof HTMLElement)) {
        return []
    }

    const tag = node.tagName.toLowerCase()
    const children = Array.from(node.childNodes).flatMap((child, index) =>
        renderHtmlNode(child, options, `${key}-${index}`, allowMentionLinks),
    )

    switch (tag) {
        case 'strong':
        case 'b':
            return [<strong key={key}>{children}</strong>]

        case 'em':
        case 'i':
            return [<em key={key}>{children}</em>]

        case 'del':
        case 's':
        case 'strike':
            return [<del key={key}>{children}</del>]

        case 'code':
            return [<code key={key}>{children}</code>]

        case 'pre':
            return [
                <pre key={key}>
                    <code>{children}</code>
                </pre>,
            ]

        case 'br':
            return [<br key={key} />]

        case 'p':
            return [<p key={key}>{children}</p>]

        case 'blockquote':
            return [<blockquote key={key}>{children}</blockquote>]

        case 'ul':
        case 'ol':
            return [
                createElement(
                    tag,
                    { key, className: getMarkdownListClass(tag === 'ol') },
                    children,
                ),
            ]

        case 'h1':
        case 'h2':
        case 'h3':
        case 'h4':
        case 'h5':
        case 'h6':
            return [
                createElement(
                    tag,
                    { key, className: MARKDOWN_HEADING_CLASS },
                    children,
                ),
            ]

        case 'li':
            return [<li key={key}>{children}</li>]

        case 'table':
            return [<table key={key}>{children}</table>]

        case 'thead':
            return [<thead key={key}>{children}</thead>]

        case 'tbody':
            return [<tbody key={key}>{children}</tbody>]

        case 'tr':
            return [<tr key={key}>{children}</tr>]

        case 'th':
            return [<th key={key}>{children}</th>]

        case 'td':
            return [<td key={key}>{children}</td>]

        case 'mark':
            return [
                <span className="text-foreground p-0" key={key}>
                    {children}
                </span>,
            ]

        case 'img':
            if (options.hideImages) {
                return []
            }
            return [
                <ResolvedImage
                    key={key}
                    src={node.getAttribute('src') ?? ''}
                    alt={node.getAttribute('alt') ?? ''}
                    className={cn('max-w-full', options.roundImages && 'block')}
                />,
            ]

        case 'a': {
            const href = node.getAttribute('href')
            if (!href) {
                return children
            }

            const resolvedHref = resolveMappedUrl({
                href,
                urlMappings: options.urlMappings,
            })
            const plainText = node.textContent

            return [
                <TextLink key={key} href={resolvedHref}>
                    {options.displayLinksWithoutProtocol
                        ? getRenderedLinkLabel({
                              resolvedHref,
                              plainText,
                              children,
                          })
                        : children}
                </TextLink>,
            ]
        }

        default:
            if (options.hideImages && (tag === 'figure' || tag === 'picture')) {
                return []
            }
            return [<Fragment key={key}>{children}</Fragment>]
    }
}
