export interface HtmlChunk {
    elementType:
        | 'paragraph'
        | 'header1'
        | 'header2'
        | 'header3'
        | 'header4'
        | 'header5'
        | 'header6'
        | 'list'
        | 'blockquote'
        | 'code'
        | 'table'
    text: string
    anchorText?: string
    headingPath?: string[]
    sourceElementTypes?: HtmlChunk['elementType'][]
}

interface HtmlNodeLike {
    nodeName: string
    nodeType: number
    textContent: string | null
    childNodes: ArrayLike<HtmlNodeLike>
}

interface HtmlElementLike extends HtmlNodeLike {
    tagName: string
    parentElement: HtmlElementLike | null
    querySelectorAll(selector: string): ArrayLike<HtmlElementLike>
}

interface HtmlDocumentLike {
    body: HtmlElementLike
    querySelector(selector: string): HtmlElementLike | null
}

const EXCLUDED_CONTAINER_TAGS = new Set([
    'aside',
    'footer',
    'form',
    'header',
    'nav',
])

function findListItems(list: HtmlNodeLike): HtmlNodeLike[] {
    return Array.from(list.childNodes).flatMap((child) => {
        const name = child.nodeName.toLowerCase()
        if (name === 'li') return [child]
        if (child.nodeType !== 1 || name === 'ul' || name === 'ol') return []
        return findListItems(child)
    })
}

function formatList(list: HtmlNodeLike, depth = 0): string {
    const items = findListItems(list)
    if (items.length === 0) return list.textContent?.trim() ?? ''

    const indent = '  '.repeat(depth)
    const ordered = list.nodeName.toLowerCase() === 'ol'
    return items
        .map((item, index) => {
            const lines: string[] = []
            let text = ''
            let hasMarker = false
            const flushText = () => {
                const trimmed = text.trim()
                text = ''
                if (trimmed) {
                    const marker = ordered ? `${index + 1}. ` : '• '
                    lines.push(
                        `${indent}${hasMarker ? '  ' : marker}${trimmed}`,
                    )
                    hasMarker = true
                }
            }
            const visit = (node: HtmlNodeLike) => {
                const name = node.nodeName.toLowerCase()
                if (name === 'ul' || name === 'ol') {
                    flushText()
                    lines.push(formatList(node, depth + 1))
                } else if (node.nodeType === 3) {
                    text += node.textContent ?? ''
                } else if (node.nodeType === 1) {
                    Array.from(node.childNodes).forEach(visit)
                }
            }
            Array.from(item.childNodes).forEach(visit)
            flushText()
            return lines.filter(Boolean).join('\n')
        })
        .filter(Boolean)
        .join('\n')
}

function formatTableCell(cell: HtmlElementLike): string {
    return (cell.textContent?.trim() ?? '')
        .replaceAll('\\', '\\\\')
        .replaceAll('|', '\\|')
        .replace(/[\r\n]+/g, ' ')
}

/**
 * Extracts chunks from a parsed HTML document in order of appearance.
 * Prefers primary content roots and keeps lists together.
 */
export function parseHtmlIntoChunks(doc: HtmlDocumentLike): HtmlChunk[] {
    const chunks: HtmlChunk[] = []

    // Determine the root element to process - prefer primary article/main content if available
    const rootElement = resolveContentRoot(doc)

    const selector =
        'p, h1, h2, h3, h4, h5, h6, ul, ol, blockquote, pre, code, table'
    const allElements = Array.from(rootElement.querySelectorAll(selector))
    const elementSet = new Set(allElements)

    // Filter to only top-level elements of interest to avoid duplicates (nested chunks)
    const elements = allElements.filter((el) => {
        if (hasExcludedContainerAncestor(el, rootElement)) {
            return false
        }

        let parent = el.parentElement
        while (parent && parent !== rootElement) {
            if (elementSet.has(parent)) {
                return false
            }
            parent = parent.parentElement
        }
        return true
    })

    for (const element of elements) {
        const tagName = element.tagName.toLowerCase()
        const textContent = element.textContent?.trim()

        if (!textContent || textContent.length < 3) continue

        let elementType: HtmlChunk['elementType'] | undefined
        let chunkText = textContent

        if (tagName === 'ul' || tagName === 'ol') {
            chunkText = formatList(element)
            if (chunkText.length < 3) continue
        }

        if (tagName === 'table') {
            const rows = Array.from(element.querySelectorAll('tr'))
            if (rows.length > 0) {
                const markdownRows: string[] = []

                const firstRow = rows[0]
                const cells = Array.from(firstRow.querySelectorAll('th, td'))
                const headerTexts = cells.map(formatTableCell)

                markdownRows.push(`| ${headerTexts.join(' | ')} |`)
                markdownRows.push(`| ${cells.map(() => '---').join(' | ')} |`)

                for (let i = 1; i < rows.length; i++) {
                    const rowCells = Array.from(
                        rows[i].querySelectorAll('th, td'),
                    )
                    const cellTexts = rowCells.map(formatTableCell)
                    markdownRows.push(`| ${cellTexts.join(' | ')} |`)
                }

                chunkText = markdownRows.join('\n')
                if (chunkText.length < 3) continue
            } else {
                continue
            }
        }

        switch (tagName) {
            case 'p':
                elementType = 'paragraph'
                break
            case 'h1':
                elementType = 'header1'
                break
            case 'h2':
                elementType = 'header2'
                break
            case 'h3':
                elementType = 'header3'
                break
            case 'h4':
                elementType = 'header4'
                break
            case 'h5':
                elementType = 'header5'
                break
            case 'h6':
                elementType = 'header6'
                break
            case 'ul':
            case 'ol':
                elementType = 'list'
                break
            case 'blockquote':
                elementType = 'blockquote'
                break
            case 'pre':
            case 'code':
                elementType = 'code'
                break
            case 'table':
                elementType = 'table'
                break
            default:
                // This should never happen since we only query for specific elements
                throw new Error(`Unexpected element type: ${tagName}`)
        }

        chunks.push({
            elementType,
            text: chunkText,
        })
    }

    return chunks
}

function resolveContentRoot(doc: HtmlDocumentLike): HtmlElementLike {
    return (
        doc.querySelector('article') ??
        doc.querySelector('main') ??
        doc.querySelector('[role="main"]') ??
        doc.body
    )
}

function hasExcludedContainerAncestor(
    element: HtmlElementLike,
    rootElement: HtmlElementLike,
): boolean {
    let parent = element.parentElement
    while (parent && parent !== rootElement) {
        if (EXCLUDED_CONTAINER_TAGS.has(parent.tagName.toLowerCase())) {
            return true
        }

        parent = parent.parentElement
    }

    return false
}
