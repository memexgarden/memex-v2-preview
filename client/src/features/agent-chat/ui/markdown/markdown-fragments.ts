import type { Element, Root, RootContent } from 'hast'

export function githubHeadingSlug(text: string): string {
    return text
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
        .replace(/ /g, '-')
}

export function hastText(node: Root | RootContent): string {
    if (node.type === 'text') return node.value
    return 'children' in node ? node.children.map(hastText).join('') : ''
}

export function rehypeHeadingIds() {
    return (tree: Root) => {
        const taken = new Set<string>()
        const visit = (node: Root | RootContent): void => {
            if (node.type === 'element' && /^h[1-6]$/.test(node.tagName)) {
                const slug = githubHeadingSlug(hastText(node))
                if (slug) {
                    let suffix = 0
                    let id = `user-content-${slug}`
                    while (taken.has(id))
                        id = `user-content-${slug}-${++suffix}`
                    taken.add(id)
                    node.properties.id = id
                }
            }
            if ('children' in node) node.children.forEach(visit)
        }
        visit(tree)
    }
}

export function handleMarkdownFragmentClick(
    event: {
        button: number
        metaKey: boolean
        ctrlKey: boolean
        shiftKey: boolean
        altKey: boolean
        preventDefault: () => void
        currentTarget: HTMLAnchorElement
    },
    href: string,
): void {
    if (
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
    )
        return
    event.preventDefault()
    let id = href.slice(1)
    try {
        id = decodeURIComponent(id)
    } catch {
        return
    }
    const root = event.currentTarget.closest('.chat-markdown')
    const target = Array.from(
        root?.querySelectorAll<HTMLElement>('[id]') ?? [],
    ).find(
        (element) =>
            element.id.replace(/^user-content-/, '') ===
            id.replace(/^user-content-/, ''),
    )
    target?.scrollIntoView({ block: 'start' })
}

export function getCodeLanguage(node: Element): string {
    const code = node.children.find(
        (child) => child.type === 'element' && child.tagName === 'code',
    )
    if (code?.type !== 'element') return ''
    const classes = code.properties.className
    return Array.isArray(classes)
        ? String(
              classes.find((value) => String(value).startsWith('language-')) ??
                  '',
          ).slice(9)
        : ''
}
