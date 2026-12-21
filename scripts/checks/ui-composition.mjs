const titleAsName = new Set(['iframe', 'object', 'embed', 'frame', 'math'])
const isSettings = /\/features\/settings\/ui\//
const descriptions = new Set([
    'CardFrameDescription',
    'FieldDescription',
    'CardDescription',
])
const headingParts = new Map([
    ['CardHeader', 'CardTitle'],
    ['CardFrameHeader', 'CardFrameTitle'],
    ['SheetHeader', 'SheetTitle'],
    ['DialogHeader', 'DialogTitle'],
    ['AlertDialogHeader', 'AlertDialogTitle'],
    ['DrawerHeader', 'DrawerTitle'],
])
const nameOf = (node) => node?.name?.name
const attribute = (node, name) =>
    node.attributes.find((item) => nameOf(item) === name)
function strings(node) {
    if (!node) return []
    switch (node.type) {
        case 'Literal':
        case 'JSXText':
            return typeof node.value === 'string' ? [node.value] : []
        case 'TemplateLiteral':
            return node.quasis.map((part) => part.value.cooked)
        case 'JSXExpressionContainer':
            return strings(node.expression)
        case 'ConditionalExpression':
            return [...strings(node.consequent), ...strings(node.alternate)]
        case 'LogicalExpression':
            return [...strings(node.left), ...strings(node.right)]
        case 'CallExpression':
            return node.arguments.flatMap(strings)
        case 'ArrayExpression':
            return node.elements.flatMap(strings)
        default:
            return []
    }
}
function staticCopy(node) {
    switch (node.type) {
        case 'JSXElement':
        case 'JSXFragment':
            return node.children.map(staticCopy).join('')
        case 'JSXExpressionContainer':
            return staticCopy(node.expression)
        case 'ConditionalExpression': {
            const yes = staticCopy(node.consequent)
            const no = staticCopy(node.alternate)
            return yes.length > no.length ? yes : no
        }
        case 'Literal':
        case 'JSXText':
        case 'TemplateLiteral':
            return strings(node).join('')
        default:
            return ''
    }
}

const classes = (node) =>
    strings(attribute(node, 'className')?.value).join(' ').split(/\s+/)
function create(context) {
    const report = (node, message) => context.report({ node, message })
    const parts = new Map()
    const part = (node) => parts.get(nameOf(node))
    const copy = (node, text) => {
        if (text?.includes('—'))
            report(
                node,
                'Replace the em dash in UI copy with a sentence break or comma.',
            )
    }
    return {
        ImportDeclaration(node) {
            for (const spec of node.specifiers) {
                const name = spec.imported?.name
                if (
                    /(?:^lucide(?:-react)?$|(?:^|\/)features\/icons$)/.test(
                        node.source.value,
                    ) &&
                    /sparkle/i.test(name)
                ) {
                    report(
                        spec,
                        'Choose an icon for the action instead of sparkles.',
                    )
                }
                if (name && /(?:^|\/)core\/ui\//.test(node.source.value))
                    parts.set(spec.local.name, name)
            }
        },
        JSXText(node) {
            copy(node, node.value)
        },
        Literal(node) {
            if (typeof node.value !== 'string') return
            // These are the creators' original video descriptions in the demo library.
            if (
                node.parent.type === 'Property' &&
                node.parent.key.name === 'description' &&
                context.filename.endsWith('/landing-page/preview-pages.ts')
            )
                return
            if (
                node.parent.type === 'VariableDeclarator' &&
                /_(?:REGEX|PATTERN)$/.test(node.parent.id.name) &&
                /^\[[^\]]+\]$/.test(node.value)
            )
                return
            copy(node, node.value)
        },
        TemplateElement(node) {
            copy(node, node.value.cooked)
        },
        JSXOpeningElement(node) {
            const tag = nameOf(node)
            if (!tag) return
            const title = attribute(node, 'title')
            if (title && /^[a-z]/.test(tag) && !titleAsName.has(tag))
                report(
                    title,
                    'Use LazyTooltip for hints and give the control an accessible name.',
                )
            const children = node.parent.children.filter(
                (child) => child.type === 'JSXElement',
            )
            const expected = headingParts.get(part(node))
            if (expected) {
                for (const child of children) {
                    const name = nameOf(child.openingElement)
                    if (/^h[1-6]$/.test(name))
                        report(
                            child.openingElement,
                            `Use ${expected} for this heading.`,
                        )
                    if (name === 'p')
                        report(
                            child.openingElement,
                            `Use ${expected.replace(/Title$/, 'Description')} for supporting text.`,
                        )
                }
            }
            if (
                isSettings.test(context.filename) &&
                descriptions.has(part(node))
            ) {
                const text = staticCopy(node.parent).replace(/\s+/g, ' ').trim()
                if (text.length > 200)
                    report(
                        node.parent,
                        'Keep settings descriptions to 200 characters so controls have room.',
                    )
            }
            const attr = attribute(node, 'className')
            if (!attr) return
            const list = classes(node)
            for (const token of list) {
                const utility = token.split(':').at(-1)
                if (!/(?:focus|selected|checked|pressed)/.test(token)) continue
                if (
                    /^ring(?:-[1-9]\d*)?$/.test(utility) &&
                    !list.some(
                        (t) =>
                            t === 'ring-inset' ||
                            t === token.replace(/ring(-\d+)?$/, 'ring-inset'),
                    )
                )
                    report(
                        attr,
                        'Use an inset focus or selection ring so the scroll container cannot clip it.',
                    )
                if (
                    /^outline-[1-9]\d*$/.test(utility) &&
                    !list.some((item) => {
                        const offset = item.match(
                            /^(.*?)-outline-offset-(\d+)$/,
                        )
                        return (
                            offset &&
                            token.startsWith(offset[1]) &&
                            Number(offset[2]) >= Number(utility.slice(8))
                        )
                    })
                )
                    report(
                        attr,
                        'Move the outline inward by its width to keep it visible.',
                    )
            }
            if (
                list.some((t) => /(^|:)overflow-(y-)?auto$/.test(t)) &&
                !list.some((t) => /^scrollbar-gutter-(stable|both)$/.test(t)) &&
                (children.some((child) =>
                    classes(child.openingElement).includes('mx-auto'),
                ) ||
                    (list.includes('flex-col')
                        ? list.includes('items-center')
                        : list.includes('justify-center')))
            ) {
                report(
                    attr,
                    'Reserve a stable scrollbar gutter for centered content with scrollbar-gutter-stable.',
                )
            }
        },
    }
}
export default {
    meta: { name: 'composition' },
    rules: { ui: { meta: { type: 'problem', schema: [] }, create } },
}
