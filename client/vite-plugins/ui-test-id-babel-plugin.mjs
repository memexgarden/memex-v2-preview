import { relative } from 'node:path'

const TEST_ID_ATTRIBUTE_NAME = 'data-testid'
const SOURCE_FILE_PATTERN = /\.(?:[cm]?[jt]sx?)$/
const TEST_SOURCE_FILE_PATTERN = /\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/
const INTERACTIVE_ELEMENT_NAMES = new Set([
    'a',
    'area',
    'audio',
    'button',
    'details',
    'input',
    'option',
    'optgroup',
    'select',
    'summary',
    'textarea',
    'video',
])
const TEXT_ELEMENT_NAMES = new Set([
    'abbr',
    'address',
    'b',
    'bdi',
    'bdo',
    'blockquote',
    'caption',
    'cite',
    'code',
    'data',
    'dd',
    'del',
    'dfn',
    'dt',
    'em',
    'figcaption',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'i',
    'ins',
    'kbd',
    'label',
    'legend',
    'li',
    'mark',
    'meter',
    'output',
    'p',
    'pre',
    'q',
    'rp',
    'rt',
    'ruby',
    's',
    'samp',
    'small',
    'span',
    'strong',
    'sub',
    'sup',
    'td',
    'text',
    'th',
    'time',
    'title',
    'tspan',
    'u',
    'var',
])
const INTERACTIVE_ROLE_NAMES = new Set([
    'button',
    'checkbox',
    'combobox',
    'link',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'option',
    'radio',
    'searchbox',
    'slider',
    'spinbutton',
    'switch',
    'tab',
    'textbox',
    'treeitem',
])

function getJSXName(name) {
    if (name.type === 'JSXIdentifier') {
        return name.name
    }

    if (name.type === 'JSXMemberExpression') {
        return `${getJSXName(name.object)}-${getJSXName(name.property)}`
    }

    if (name.type === 'JSXNamespacedName') {
        return `${name.namespace.name}-${name.name.name}`
    }

    return 'element'
}

function getTestId({ filename, projectRoot, elementName, loc }) {
    const sourcePath = relative(projectRoot, filename)
        .replace(/\\/g, '/')
        .replace(SOURCE_FILE_PATTERN, '')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .replace(/^-+|-+$/g, '')
        .toLowerCase()
    const normalizedElementName = elementName
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .toLowerCase()

    return `ui-${sourcePath}-${normalizedElementName}-${loc.start.line}-${loc.start.column}`
}

function hasExplicitTestId(attributes) {
    return attributes.some(
        (attribute) =>
            attribute.type === 'JSXAttribute' &&
            attribute.name.type === 'JSXIdentifier' &&
            attribute.name.name === TEST_ID_ATTRIBUTE_NAME,
    )
}

function getJSXAttribute(attributes, attributeName) {
    return attributes.find(
        (attribute) =>
            attribute.type === 'JSXAttribute' &&
            attribute.name.type === 'JSXIdentifier' &&
            attribute.name.name === attributeName,
    )
}

function isIntrinsicElement(name) {
    return (
        name.type === 'JSXIdentifier' &&
        name.name.length > 0 &&
        name.name === name.name.toLowerCase()
    )
}

function hasInteractiveRole(attributes) {
    const roleAttribute = getJSXAttribute(attributes, 'role')

    return (
        roleAttribute?.value?.type === 'StringLiteral' &&
        INTERACTIVE_ROLE_NAMES.has(roleAttribute.value.value)
    )
}

function hasInteractionHandler(attributes) {
    return attributes.some(
        (attribute) =>
            attribute.type === 'JSXAttribute' &&
            attribute.name.type === 'JSXIdentifier' &&
            /^on[A-Z]/.test(attribute.name.name),
    )
}

function hasDirectTextOrVariableChild(element) {
    return element.children.some(
        (child) =>
            (child.type === 'JSXText' && /\S/.test(child.value)) ||
            (child.type === 'JSXExpressionContainer' &&
                child.expression.type !== 'JSXEmptyExpression') ||
            child.type === 'JSXSpreadChild',
    )
}

function isJSXElementEligibleForTestId(openingElement, element) {
    if (!isIntrinsicElement(openingElement.name)) {
        return false
    }

    const elementName = openingElement.name.name

    return (
        INTERACTIVE_ELEMENT_NAMES.has(elementName) ||
        TEXT_ELEMENT_NAMES.has(elementName) ||
        hasInteractionHandler(openingElement.attributes) ||
        hasInteractiveRole(openingElement.attributes) ||
        getJSXAttribute(openingElement.attributes, 'contentEditable') != null ||
        getJSXAttribute(openingElement.attributes, 'tabIndex') != null ||
        hasDirectTextOrVariableChild(element)
    )
}

function isDomElementEligibleForTestId(elementName) {
    return (
        INTERACTIVE_ELEMENT_NAMES.has(elementName) ||
        TEXT_ELEMENT_NAMES.has(elementName)
    )
}

function shouldInstrument(filename, projectRoot) {
    const normalizedFilename = filename.replace(/\\/g, '/')
    const normalizedProjectRoot = projectRoot.replace(/\\/g, '/')
    const relativePath = relative(normalizedProjectRoot, normalizedFilename).replace(
        /\\/g,
        '/',
    )

    return (
        SOURCE_FILE_PATTERN.test(normalizedFilename) &&
        !TEST_SOURCE_FILE_PATTERN.test(normalizedFilename) &&
        (relativePath.startsWith('client/src/') || relativePath.startsWith('common/'))
    )
}

function isDomDocumentExpression(node) {
    if (node.type === 'Identifier') {
        return node.name === 'document'
    }

    return (
        node.type === 'MemberExpression' &&
        !node.computed &&
        node.property.type === 'Identifier' &&
        (node.property.name === 'document' ||
            node.property.name === 'ownerDocument')
    )
}

function isDocumentCreateElementCall(node) {
    return (
        node.callee.type === 'MemberExpression' &&
        !node.callee.computed &&
        node.callee.property.type === 'Identifier' &&
        node.callee.property.name === 'createElement' &&
        isDomDocumentExpression(node.callee.object) &&
        node.arguments.length > 0 &&
        node.arguments[0]?.type === 'StringLiteral'
    )
}

export function createUiTestIdBabelPlugin(api, options = {}) {
    const projectRoot = options.projectRoot

    if (typeof projectRoot !== 'string') {
        throw new Error('ui-test-id Babel plugin requires a projectRoot option')
    }

    return {
        name: 'memex-ui-test-ids',
        visitor: {
            Program: {
                enter(path, state) {
                    state.uiTestIdProgramPath = path
                    state.uiTestIdHelperIdentifier =
                        path.scope.generateUidIdentifier('withGeneratedUiTestId')
                },
                exit(_path, state) {
                    if (!state.uiTestIdUsesRuntimeHelper) {
                        return
                    }

                    state.uiTestIdProgramPath.unshiftContainer(
                        'body',
                        api.types.importDeclaration(
                            [
                                api.types.importSpecifier(
                                    state.uiTestIdHelperIdentifier,
                                    api.types.identifier('withGeneratedUiTestId'),
                                ),
                            ],
                            api.types.stringLiteral(
                                '@/features/core/ui/ui-test-id',
                            ),
                        ),
                    )
                },
            },
            JSXOpeningElement(path, state) {
                const filename = state.filename
                const element = path.parentPath.node

                if (
                    typeof filename !== 'string' ||
                    !shouldInstrument(filename, projectRoot) ||
                    element.type !== 'JSXElement' ||
                    !isJSXElementEligibleForTestId(path.node, element) ||
                    hasExplicitTestId(path.node.attributes) ||
                    path.node.loc == null
                ) {
                    return
                }

                path.node.attributes.unshift(
                    api.types.jsxAttribute(
                        api.types.jsxIdentifier(TEST_ID_ATTRIBUTE_NAME),
                        api.types.stringLiteral(
                            getTestId({
                                filename,
                                projectRoot,
                                elementName: getJSXName(path.node.name),
                                loc: path.node.loc,
                            }),
                        ),
                    ),
                )
            },
            CallExpression(path, state) {
                const filename = state.filename

                if (
                    typeof filename !== 'string' ||
                    !shouldInstrument(filename, projectRoot) ||
                    !isDocumentCreateElementCall(path.node) ||
                    !isDomElementEligibleForTestId(path.node.arguments[0].value) ||
                    path.node.loc == null
                ) {
                    return
                }

                state.uiTestIdUsesRuntimeHelper = true
                path.replaceWith(
                    api.types.callExpression(
                        api.types.cloneNode(state.uiTestIdHelperIdentifier),
                        [
                            path.node,
                            api.types.stringLiteral(
                                getTestId({
                                    filename,
                                    projectRoot,
                                    elementName: path.node.arguments[0].value,
                                    loc: path.node.loc,
                                }),
                            ),
                        ],
                    ),
                )
                path.skip()
            },
        },
    }
}

export default createUiTestIdBabelPlugin
