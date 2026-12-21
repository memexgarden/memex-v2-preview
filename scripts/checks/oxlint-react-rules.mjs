// React rules that oxlint does not have, or has without the
// option that Memex uses.

const modules = {
    react: 'React',
    'react-addons-perf': 'ReactPerf',
    'react-dom': 'ReactDOM',
    'react-dom/server': 'ReactDOMServer',
}
const deprecated = new Map([
    ['React.renderComponent', 'React.render'],
    ['React.renderComponentToString', 'React.renderToString'],
    ['React.renderComponentToStaticMarkup', 'React.renderToStaticMarkup'],
    ['React.isValidComponent', 'React.isValidElement'],
    ['React.PropTypes.component', 'React.PropTypes.element'],
    ['React.PropTypes.renderable', 'React.PropTypes.node'],
    ['React.isValidClass', undefined],
    ['this.transferPropsTo', 'spread operator ({...})'],
    ['React.addons.classSet', 'the npm module classnames'],
    ['React.addons.cloneWithProps', 'React.cloneElement'],
    ['React.render', 'createRoot'],
    ['React.unmountComponentAtNode', 'root.unmount'],
    ['React.findDOMNode', 'a ref'],
    ['React.renderToString', 'ReactDOMServer.renderToString'],
    ['React.renderToStaticMarkup', 'ReactDOMServer.renderToStaticMarkup'],
    ['React.addons.LinkedStateMixin', undefined],
    ['ReactPerf.printDOM', 'ReactPerf.printOperations'],
    ['Perf.printDOM', 'Perf.printOperations'],
    ['ReactPerf.getMeasurementsSummaryMap', 'ReactPerf.getWasted'],
    ['Perf.getMeasurementsSummaryMap', 'Perf.getWasted'],
    ['React.createClass', 'a class or a function component'],
    ['React.addons.TestUtils', 'ReactDOM.TestUtils'],
    ['React.PropTypes', 'the npm module prop-types'],
    ['React.DOM', 'the npm module react-dom-factories'],
    ['componentWillMount', 'UNSAFE_componentWillMount'],
    ['componentWillReceiveProps', 'UNSAFE_componentWillReceiveProps'],
    ['componentWillUpdate', 'UNSAFE_componentWillUpdate'],
    ['ReactDOM.render', 'createRoot'],
    ['ReactDOM.hydrate', 'hydrateRoot'],
    ['ReactDOM.unmountComponentAtNode', 'root.unmount'],
    ['ReactDOMServer.renderToNodeStream', 'renderToPipeableStream'],
])
const componentBase = /^(?:React\.)?(?:Pure)?Component$/
const classFactory = /^(?:createReactClass|React\.createClass)$/

export const noDeprecated = {
    meta: { type: 'problem', schema: [] },
    create(context) {
        const textOf = (node) => context.sourceCode.getText(node)
        const check = (name, node) => {
            if (!deprecated.has(name)) return
            const use = deprecated.get(name)
            context.report({
                node,
                message: `${name} is deprecated in React${use ? `, use ${use} instead` : ''}.`,
            })
        }
        const checkMembers = (members) => {
            for (const member of members) {
                check(member.key?.name ?? member.key?.value, member.key)
            }
        }
        const checkClass = (node) => {
            if (
                node.superClass &&
                componentBase.test(textOf(node.superClass))
            ) {
                checkMembers(node.body.body)
            }
        }
        return {
            MemberExpression: (node) => check(textOf(node), node),
            ImportDeclaration(node) {
                for (const specifier of node.specifiers) {
                    check(
                        `${modules[node.source.value]}.${specifier.imported?.name}`,
                        specifier,
                    )
                }
            },
            'VariableDeclarator[id.type="ObjectPattern"]'({ id, init }) {
                const owner =
                    init?.type === 'CallExpression' &&
                    init.callee.name === 'require'
                        ? modules[init.arguments[0]?.value]
                        : init?.name
                for (const property of id.properties) {
                    check(`${owner}.${property.key?.name}`, property)
                }
            },
            ClassDeclaration: checkClass,
            ClassExpression: checkClass,
            ObjectExpression(node) {
                if (
                    node.parent.type === 'CallExpression' &&
                    classFactory.test(textOf(node.parent.callee))
                ) {
                    checkMembers(node.properties)
                }
            },
        }
    },
}

const expressionOf = (value) =>
    value?.type === 'JSXExpressionContainer' ? value.expression : value
const textValue = (node) =>
    String(
        node?.type === 'TemplateLiteral'
            ? node.quasis[0].value.cooked
            : node?.value,
    ).toLowerCase()

// oxlint's own rule misses an href that is an expression.
export const noTargetBlank = {
    meta: { type: 'problem', schema: [] },
    create: (context) => ({
        'JSXOpeningElement[name.name="a"]'(node) {
            const valueOf = (name) =>
                expressionOf(
                    node.attributes.findLast(
                        (attribute) => attribute.name?.name === name,
                    )?.value,
                )
            const branches = (value) =>
                value?.type === 'ConditionalExpression'
                    ? [value.consequent, value.alternate].map(textValue)
                    : [textValue(value), textValue(value)]
            const href = valueOf('href')
            const target = valueOf('target')
            const rel = valueOf('rel')
            const targets = branches(target)
            const rels = branches(rel)
            // `rel={external ? 'noreferrer' : undefined}` is safe when the
            // target has the same condition.
            const sameCondition =
                rel?.type !== 'ConditionalExpression' ||
                (target?.type === 'ConditionalExpression' &&
                    context.sourceCode.getText(rel.test) ===
                        context.sourceCode.getText(target.test))
            const isSafe = (index) =>
                (sameCondition ? [rels[index]] : rels).every((value) =>
                    value.split(' ').includes('noreferrer'),
                )
            if (
                href &&
                (href.type !== 'Literal' ||
                    /^(?:\w+:|\/\/)/.test(String(href.value))) &&
                targets.some(
                    (value, index) => value === '_blank' && !isSafe(index),
                )
            ) {
                context.report({
                    node,
                    message:
                        'Using target="_blank" without rel="noreferrer" is a security risk: the opened page can reach this one.',
                })
            }
        },
    }),
}

// oxlint's own rule knows only the names React and ReactDOM.
export const noFindDomNode = {
    meta: { type: 'problem', schema: [] },
    create: (context) => ({
        'CallExpression:matches([callee.name="findDOMNode"], [callee.property.name="findDOMNode"])':
            (node) =>
                context.report({
                    node,
                    message: 'Do not use findDOMNode. Use a ref.',
                }),
    }),
}
