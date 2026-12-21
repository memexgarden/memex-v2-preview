import ts from 'typescript'
import { typeServices } from './oxlint-type-services.mjs'

// The `typescript/return-await` rule with its default option,
// `in-try-catch`: a returned promise is awaited where a catch, a finally or a
// `using` depends on it, and not awaited anywhere else. oxlint has the rule
// only with the extra oxlint-tsgolint package.
const functionTypes = new Set([
    'FunctionDeclaration',
    'FunctionExpression',
    'ArrowFunctionExpression',
])
const messages = {
    nonPromiseAwait:
        'Returning an awaited value that is not a promise is not allowed.',
    disallowedPromiseAwait:
        'Returning an awaited promise is not allowed in this context.',
    requiredPromiseAwait:
        'Returning an awaited promise is required in this context.',
}

const constituents = (type) => (type.isUnion() ? type.types : [type])

function isThenable(checker, node, type) {
    const takesCallback = (signature) => {
        const [parameter] = signature.parameters
        if (!parameter) return false
        let callback = checker.getApparentType(
            checker.getTypeOfSymbolAtLocation(parameter, node),
        )
        if (parameter.valueDeclaration?.dotDotDotToken) {
            callback = callback.getNumberIndexType()
            if (!callback) return false
        }
        return constituents(callback).some(
            (part) => part.getCallSignatures().length > 0,
        )
    }
    return constituents(checker.getApparentType(type)).some((part) => {
        const then = part.getProperty('then')
        return (
            then !== undefined &&
            constituents(checker.getTypeOfSymbolAtLocation(then, node)).some(
                (member) => member.getCallSignatures().some(takesCallback),
            )
        )
    })
}

function awaitable(checker, node, type) {
    const constraint =
        type.flags & ts.TypeFlags.TypeParameter
            ? checker.getBaseConstraintOfType(type)
            : type
    if (
        !constraint ||
        constraint.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)
    )
        return 'maybe'
    return isThenable(checker, node, constraint) ? 'always' : 'never'
}

// A `using` declaration above the node, in the same function, ends with the
// block, so the promise has to settle first.
function followsUsing(node) {
    for (
        let current = node;
        current.parent && !functionTypes.has(current.type);
        current = current.parent
    ) {
        const statements =
            current.parent.type === 'SwitchCase'
                ? current.parent.consequent
                : current.parent.body
        if (
            Array.isArray(statements) &&
            statements.some(
                (statement) =>
                    (statement.kind ?? '').endsWith('using') &&
                    statement.range[1] < node.range[0],
            )
        )
            return true
    }
    return false
}

// Whether a catch or a finally still runs after an error at this node.
function affectsErrorHandling(node) {
    for (
        let current = node;
        current.parent && !functionTypes.has(current.type);
        current = current.parent
    ) {
        const { parent } = current
        if (parent.type !== 'TryStatement') continue
        if (parent.block === current) return true
        if (parent.handler === current && parent.finalizer) return true
    }
    return false
}

const returnedNodes = (node) =>
    node.type === 'ConditionalExpression'
        ? [...returnedNodes(node.alternate), ...returnedNodes(node.consequent)]
        : [node]

export const returnAwait = {
    meta: { type: 'problem', fixable: 'code', schema: [], messages },
    create(context) {
        // Types are slow to load, and the rule reads only async functions.
        if (!/\basync\b/.test(context.sourceCode.text)) return {}
        const removeAwait = (node) => (fixer) =>
            fixer.removeRange([node.range[0], node.argument.range[0]])
        const check = (node) => {
            const { checker, tsNode } = typeServices(context)
            const isAwait = node.type === 'AwaitExpression'
            const promise = tsNode(isAwait ? node.argument : node)
            const result = awaitable(
                checker,
                tsNode(node),
                checker.getTypeAtLocation(promise),
            )
            if (result !== 'always') {
                if (isAwait && result === 'never') {
                    context.report({
                        node,
                        messageId: 'nonPromiseAwait',
                        fix: removeAwait(node),
                    })
                }
            } else if (affectsErrorHandling(node) || followsUsing(node)) {
                if (!isAwait) {
                    context.report({ node, messageId: 'requiredPromiseAwait' })
                }
            } else if (isAwait) {
                context.report({
                    node,
                    messageId: 'disallowedPromiseAwait',
                    fix: removeAwait(node),
                })
            }
        }
        return {
            'ArrowFunctionExpression[async=true]'(node) {
                if (node.body.type !== 'BlockStatement') {
                    returnedNodes(node.body).forEach(check)
                }
            },
            ReturnStatement(node) {
                let owner = node.parent
                while (owner && !functionTypes.has(owner.type)) {
                    owner = owner.parent
                }
                if (owner?.async && node.argument) {
                    returnedNodes(node.argument).forEach(check)
                }
            },
        }
    },
}
