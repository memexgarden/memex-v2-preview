export interface CleanedPageHtml {
    cleanedHtml: string
    innerText: string
}

type HtmlCleanerAttribute = {
    name: string
    value: string
}

type HtmlCleanerAttributeList = {
    length: number
    [index: number]: HtmlCleanerAttribute
}

type HtmlCleanerElementList = {
    forEach(callback: (element: HtmlCleanerElement) => void): void
}

type HtmlCleanerNode = {
    nodeType: number
    textContent: string | null
    childNodes: ArrayLike<HtmlCleanerNode>
    remove(): void
}

export type HtmlCleanerElement = HtmlCleanerNode & {
    tagName: string
    attributes: HtmlCleanerAttributeList
    getAttribute(name: string): string | null
    querySelectorAll(selectors: string): HtmlCleanerElementList
    cloneNode(deep?: boolean): unknown
    appendChild(node: unknown): unknown
    replaceWith(...nodes: unknown[]): void
    removeAttribute(name: string): void
    innerHTML: string
    outerHTML: string
    innerText?: string
}

export type HtmlCleanerDocument = {
    documentElement: HtmlCleanerElement
    querySelector(selectors: string): HtmlCleanerElement | null
}

const TEXT_NODE = 3
const COMMENT_NODE = 8
const OG_META_ATTRIBUTES = new Set(['property', 'name', 'content'])

function visitDescendantNodes(
    root: HtmlCleanerNode,
    visit: (node: HtmlCleanerNode) => void,
): void {
    for (const node of Array.from(root.childNodes)) {
        visit(node)
        visitDescendantNodes(node, visit)
    }
}

function normalizeTextContent(text: string): string {
    return text
        .replace(/data:[^;]+;[^,"'\s>]+/gi, '')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/ {3,}/g, '  ')
        .replace(/\u00a0/g, '')
}

function isEmptyDiv(element: HtmlCleanerElement): boolean {
    return Array.from(element.childNodes).every(
        (node) => node.nodeType === TEXT_NODE && !node.textContent?.trim(),
    )
}

// All cleaning happens on the parsed tree and serialization comes last. Editing
// the serialized string can turn comments, text or tag names into live markup.
export function cleanHtmlDocument(doc: HtmlCleanerDocument): CleanedPageHtml {
    // Step 1: Clean the head - keep only og:meta tags
    const headElement = doc.querySelector('head')
    if (headElement) {
        const ogMetaTags: unknown[] = []
        const metaTags = headElement.querySelectorAll('meta')
        metaTags.forEach((meta) => {
            const property = meta.getAttribute('property')
            const name = meta.getAttribute('name')
            if (
                (property && property.startsWith('og:')) ||
                (name && name.startsWith('og:'))
            ) {
                for (let i = meta.attributes.length - 1; i >= 0; i--) {
                    const attrName = meta.attributes[i].name
                    if (!OG_META_ATTRIBUTES.has(attrName.toLowerCase())) {
                        meta.removeAttribute(attrName)
                    }
                }
                ogMetaTags.push(meta.cloneNode(true))
            }
        })

        headElement.innerHTML = ''
        ogMetaTags.forEach((tag) => headElement.appendChild(tag))
    }

    // Step 2: Remove non-content elements from the body or, if absent,
    // the document element. The next steps use the same root.
    const elementsToRemove = [
        'script',
        'style',
        'noscript',
        'meta',
        'link',
        'base',
        'iframe',
        'object',
        'embed',
        'param',
        'source',
        'track',
        'area',
        'map',
        'form',
        'input',
        'button',
        'select',
        'textarea',
        'label',
        'aside',
        'fieldset',
        'legend',
        'datalist',
        'optgroup',
        'option',
        'keygen',
        'output',
        'progress',
        'meter',
        'details',
        'summary',
        'dialog',
        'menu',
        'menuitem',
        'command',
        'canvas',
        'svg',
        'math',
        'template',
        'nav',
        'header',
        'footer',
        'sup',
        'frameset',
        'frame',
        'noframes',
        'noembed',
        'xmp',
        'plaintext',
    ]

    const bodyElement = doc.querySelector('body')
    // Frameset documents and fragments have no body element.
    const contentRoot = bodyElement ?? doc.documentElement
    if (
        !bodyElement &&
        contentRoot &&
        elementsToRemove.includes(contentRoot.tagName.toLowerCase())
    ) {
        return { cleanedHtml: '', innerText: '' }
    }
    if (contentRoot) {
        elementsToRemove.forEach((tagName) => {
            const elements = contentRoot.querySelectorAll(tagName)
            elements.forEach((el) => el.remove())
        })
    }

    // Step 3: Remove elements with data URLs before removing attributes.
    if (contentRoot) {
        const allElements = contentRoot.querySelectorAll('*')
        allElements.forEach((el) => {
            const attrs = el.attributes
            for (let i = 0; i < attrs.length; i++) {
                const attrValue = attrs[i].value
                if (attrValue && attrValue.startsWith('data:')) {
                    el.remove()
                    return
                }
            }
        })
    }

    // Step 4: Remove all attributes from elements
    // (except og:meta tags in head which need their attributes)

    const htmlElement = doc.documentElement
    if (htmlElement) {
        while (htmlElement.attributes.length > 0) {
            htmlElement.removeAttribute(htmlElement.attributes[0].name)
        }
    }

    // Remove attributes from head element (but not its children - the og:meta tags)
    if (headElement) {
        while (headElement.attributes.length > 0) {
            headElement.removeAttribute(headElement.attributes[0].name)
        }
    }

    if (bodyElement) {
        while (bodyElement.attributes.length > 0) {
            bodyElement.removeAttribute(bodyElement.attributes[0].name)
        }
    }

    // Remove attributes from all elements inside body
    if (contentRoot) {
        const remainingElements = contentRoot.querySelectorAll('*')
        remainingElements.forEach((el) => {
            while (el.attributes.length > 0) {
                el.removeAttribute(el.attributes[0].name)
            }
        })
    }

    const innerText = bodyElement?.innerText ?? ''

    if (!htmlElement) {
        return { cleanedHtml: '', innerText }
    }

    // Step 5: Remove comments, so their text cannot be parsed as markup later
    visitDescendantNodes(htmlElement, (node) => {
        if (node.nodeType === COMMENT_NODE) {
            node.remove()
        }
    })

    // Step 6: Remove all custom/non-standard DOM elements (web components with hyphens)
    contentRoot?.querySelectorAll('*').forEach((el) => {
        if (el.tagName.includes('-')) {
            el.remove()
        }
    })

    visitDescendantNodes(htmlElement, (node) => {
        if (node.nodeType !== TEXT_NODE || !node.textContent) {
            return
        }
        const normalizedText = normalizeTextContent(node.textContent)
        if (normalizedText !== node.textContent) {
            node.textContent = normalizedText
        }
    })

    contentRoot?.querySelectorAll('a, span').forEach((el) => {
        el.replaceWith(...Array.from(el.childNodes))
    })

    // Step 9: Remove empty divs (may need multiple passes for nested empty divs)
    let removedEmptyDiv = true
    while (removedEmptyDiv) {
        removedEmptyDiv = false
        contentRoot?.querySelectorAll('div').forEach((el) => {
            if (isEmptyDiv(el)) {
                el.remove()
                removedEmptyDiv = true
            }
        })
    }

    return {
        cleanedHtml: htmlElement.outerHTML.trim(),
        innerText,
    }
}
