import { dirname, resolve } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import ts from 'typescript'
import { noRenderGlobalState } from './oxlint-render-state-reads.mjs'
import { isTypescript, typeServices } from './oxlint-type-services.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const retiredPaths = [
    'common/src/features/ui-logic',
    'common/src/features/stateful-logic',
    'common/src/utils/events',
].map((path) => resolve(root, path))
const legacyMembers = new Set([
    'shouldReload',
    'getInitialState',
    'cleanupFns',
    'emitAsync',
])
const coreLogicPaths = [
    'client/src/features/core/logic',
    'client/touchpoints/mobile/src/features/core/logic',
].map((path) => resolve(root, path))
// The names of hand-written input setters, such as setViewInputs, syncInputs,
// synchronizeChatProps or synchronizeRoute. Form field setters such as
// setUrlInput end in a singular Input and do not match.
const manualInputSetter =
    /^(?:(?:set|sync|synchronize)\w*Inputs|(?:sync|synchronize)\w*Props|synchronize(?:[A-Z]\w*)?)$/
const memoizationMembers = new Set(['useMemo', 'useCallback', 'memo'])
const logicHooks = new Set(['useLogic', 'useNativeLogic'])
const newOnEachRender = new Set([
    'ArrowFunctionExpression',
    'FunctionExpression',
    'NewExpression',
    'CallExpression',
    'ClassExpression',
    'JSXElement',
    'JSXFragment',
])
const typeWrappers = new Set([
    'TSAsExpression',
    'TSSatisfiesExpression',
    'TSNonNullExpression',
    'TSTypeAssertion',
])

const effectHooks = new Set([
    'useEffect',
    'useLayoutEffect',
    'useInsertionEffect',
])
// Words required after `Effect:`, so `// Effect: DOM` is not enough.
const minimumEffectReasonWords = 3
const hookName = /^use[A-Z0-9]/
const componentName = /^[A-Z]/
const loops = new Set([
    'ForStatement',
    'ForInStatement',
    'ForOfStatement',
    'WhileStatement',
    'DoWhileStatement',
])
const functionTypes = new Set([
    'FunctionDeclaration',
    'FunctionExpression',
    'ArrowFunctionExpression',
])

function unwrap(node) {
    while (node && typeWrappers.has(node.type)) node = node.expression
    return node
}

function findVariable(context, identifier) {
    let scope = context.sourceCode.getScope(identifier)
    while (scope) {
        const variable = scope.set.get(identifier.name)
        if (variable) return variable
        scope = scope.upper
    }
    return undefined
}

// Visits a node's subtree. `enter` returns false to skip a node's children.
function walk(context, node, enter) {
    if (enter(node) === false) return
    for (const key of context.sourceCode.visitorKeys[node.type] ?? []) {
        const child = node[key]
        for (const item of Array.isArray(child) ? child : [child]) {
            if (item && typeof item.type === 'string')
                walk(context, item, enter)
        }
    }
}

// Walks a function's own body, without entering nested functions.
function walkOwnBody(context, fn, enter) {
    walk(context, fn.body, (node) =>
        functionTypes.has(node.type) ? false : enter(node),
    )
}

function containsJsx(context, node) {
    let found = false
    walk(context, node, (child) => {
        if (found || functionTypes.has(child.type)) return false
        if (child.type === 'JSXElement' || child.type === 'JSXFragment') {
            found = true
            return false
        }
    })
    return found
}

function returnsJsx(context, fn) {
    if (fn.body.type !== 'BlockStatement') return containsJsx(context, fn.body)
    let found = false
    walkOwnBody(context, fn, (node) => {
        if (found) return false
        if (
            node.type === 'ReturnStatement' &&
            node.argument &&
            containsJsx(context, node.argument)
        )
            found = true
    })
    return found
}

function callsHook(context, fn) {
    let found = false
    walkOwnBody(context, fn, (node) => {
        if (found) return false
        if (node.type !== 'CallExpression') return
        const callee = node.callee
        const name =
            callee.type === 'Identifier'
                ? callee.name
                : callee.type === 'MemberExpression'
                  ? propertyName(callee)
                  : undefined
        if (hookName.test(name ?? '')) found = true
    })
    return found
}

// The name a function is known by: its own id, the variable it initialises,
// or the variable a wrapper call such as forwardRef(...) or memo(...) initialises.
function functionName(fn) {
    if (fn.id) return fn.id.name
    let parent = fn.parent
    while (typeWrappers.has(parent?.type)) parent = parent.parent
    if (parent?.type === 'CallExpression' && parent.arguments.includes(fn)) {
        parent = parent.parent
        while (typeWrappers.has(parent?.type)) parent = parent.parent
    }
    return parent?.type === 'VariableDeclarator' &&
        parent.id.type === 'Identifier'
        ? parent.id.name
        : undefined
}

// A custom hook is a function named use[A-Z0-9]…; a component is a function
// whose name starts with an uppercase letter and that returns JSX or calls a hook.
function isComponentOrHook(context, fn) {
    const name = functionName(fn)
    if (!name) return false
    if (hookName.test(name)) return true
    return (
        componentName.test(name) &&
        (returnsJsx(context, fn) || callsHook(context, fn))
    )
}

function enclosingFunction(node) {
    let current = node.parent
    while (current && !functionTypes.has(current.type)) current = current.parent
    return current
}

// Handler logic: an await, a try statement, a loop, more than one if or
// switch, or more than three statements, counted through the whole body.
function hasHandlerLogic(context, fn) {
    let branches = 0
    let statements = 0
    let found = false
    walk(context, fn.body, (node) => {
        if (found) return false
        if (
            node.type === 'AwaitExpression' ||
            node.type === 'TryStatement' ||
            loops.has(node.type)
        ) {
            found = true
            return false
        }
        if (node.type === 'IfStatement' || node.type === 'SwitchStatement')
            branches += 1
        if (
            /Statement$|Declaration$/.test(node.type) &&
            node.type !== 'BlockStatement' &&
            node.type !== 'EmptyStatement'
        )
            statements += 1
    })
    return found || branches > 1 || statements > 3
}

function propertyName(node) {
    const property = node.property ?? node.key
    return node.computed || property?.type === 'Literal'
        ? property?.value
        : property?.name
}

// Tracks imports and class declarations to tell whether a class is a Logic.
function logicClasses() {
    const imports = new Map()
    const classes = new Map()
    const isLogic = (node, seen = new Set()) => {
        if (!node?.superClass || seen.has(node)) return false
        seen.add(node)
        const base = node.superClass.name
        const name = imports.get(base) ?? base ?? ''
        return (
            /Logic(?:WithRPC)?$|LogicPlugin$/.test(name) ||
            isLogic(classes.get(base), seen)
        )
    }
    const ownerIsLogic = (context, node) =>
        isLogic(
            context.sourceCode
                .getAncestors(node)
                .toReversed()
                .find(
                    (ancestor) =>
                        ancestor.type === 'ClassDeclaration' ||
                        ancestor.type === 'ClassExpression',
                ),
        )
    return {
        ownerIsLogic,
        visitors: {
            ImportDeclaration(node) {
                for (const specifier of node.specifiers) {
                    if (specifier.type === 'ImportSpecifier') {
                        imports.set(
                            specifier.local.name,
                            specifier.imported.name,
                        )
                    }
                }
            },
            ClassDeclaration(node) {
                if (node.id) classes.set(node.id.name, node)
            },
        },
    }
}

// logic-render-reads: a Logic is found by its name (`logic`, `…Logic`), by the
// hooks that give or take one, or, where type information exists, by its
// class extending one of these base classes.
const logicVariableName = /^(?:logic|[a-z]\w*Logic)$/
const logicBaseClasses = new Set(['Logic', 'LogicWithRPC', 'LogicPlugin'])
const logicOwnerHooks = new Set(['useLogic', 'useNativeLogic'])
const logicObserverHooks = new Set([
    'useLogicState',
    'useNativeLogicInstance',
    'useNativeLogicValue',
])
const renderName = /^(?:[A-Z]|use[A-Z0-9])/
// A callback of these array methods runs while the component renders.
const renderCallbacks = new Set([
    'every',
    'filter',
    'find',
    'findIndex',
    'findLast',
    'findLastIndex',
    'flatMap',
    'forEach',
    'map',
    'reduce',
    'some',
    'sort',
    'toSorted',
])

function isRenderCallback(fn) {
    const call = fn.parent
    return (
        call?.type === 'CallExpression' &&
        call.arguments.includes(fn) &&
        call.callee.type === 'MemberExpression' &&
        renderCallbacks.has(propertyName(call.callee))
    )
}

// The component or hook whose render runs this node, or undefined when the
// node runs in a handler, an effect or any other callback.
function renderFunction(node) {
    let fn = enclosingFunction(node)
    while (fn && isRenderCallback(fn)) fn = enclosingFunction(fn)
    return fn && renderName.test(functionName(fn) ?? '') ? fn : undefined
}

// A ref object handed to a JSX `ref` attribute, `ref={logic.inputRef}` or
// `ref={logic.getRef(id)}`: React writes it after commit and render never
// reads what it holds, so caching it is correct.
function passedToRef(node) {
    let value =
        node.parent?.type === 'CallExpression' && node.parent.callee === node
            ? node.parent
            : node
    while (typeWrappers.has(value.parent?.type)) value = value.parent
    const container = value.parent
    return (
        container?.type === 'JSXExpressionContainer' &&
        container.parent?.type === 'JSXAttribute' &&
        container.parent.name.type === 'JSXIdentifier' &&
        container.parent.name.name === 'ref'
    )
}

function extendsLogic(checker, type, seen = new Set()) {
    if (!type || seen.has(type)) return false
    seen.add(type)
    if (type.isUnionOrIntersection())
        return type.types.some((part) => extendsLogic(checker, part, seen))
    const target = type.target ?? type
    if (!(target.objectFlags & ts.ObjectFlags.ClassOrInterface)) return false
    if (logicBaseClasses.has(target.symbol?.name)) return true
    return (checker.getBaseTypes(target) ?? []).some((base) =>
        extendsLogic(checker, base, seen),
    )
}

// What reading `property` of a Logic gives: a method or a function field (a
// stable reference, fine to pass as a handler), a readonly field (a stable
// object such as `events`), or a getter or mutable field whose value can change
// behind React's back. Without type information only `state` is known.
function memberKind(checker, symbol, name) {
    if (name === 'state') return 'changing'
    if (!checker || !symbol) return 'unknown'
    if (symbol.flags & ts.SymbolFlags.Alias)
        symbol = checker.getAliasedSymbol(symbol)
    if (symbol.flags & ts.SymbolFlags.Method) return 'stable'
    if (symbol.flags & ts.SymbolFlags.GetAccessor) return 'changing'
    if (symbol.flags & ts.SymbolFlags.Property) {
        const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0]
        if (declaration) {
            const type = checker.getTypeOfSymbolAtLocation(symbol, declaration)
            if (type.getCallSignatures().length > 0) return 'stable'
        }
        const readonly =
            ts.getCheckFlags?.(symbol) & ts.CheckFlags.Readonly ||
            (symbol.declarations ?? []).some(
                (item) =>
                    ts.getCombinedModifierFlags(item) &
                    ts.ModifierFlags.Readonly,
            )
        return readonly ? 'stable' : 'changing'
    }
    return 'unknown'
}

function rule(message, create) {
    return {
        meta: {
            type: 'problem',
            schema: [],
            messages: { forbidden: message },
        },
        create,
    }
}

export default {
    meta: { name: 'memex-logic' },
    rules: {
        // Coding agents read this message and act on it, so it walks through
        // the alternatives in the order they should be tried.
        'effect-needs-reason': rule(
            "This effect has no `// Effect:` comment directly above it. Effects are a last resort, so first check in this order: if it computes a value from props or state, compute it during render; if it responds to a user action or to the Logic's own state change, do it in that Logic method; if it resets something when an input changes, do it in the Logic's onInputsChange (or remount the component with a key); if it loads data, load it in the Logic (onInitialize, executeTask or onInputsChange); if it starts or stops a Logic, use onInitialize, registerCleanup or onCleanup; if it keeps the latest value in a ref, move the callback into the Logic. Only when it keeps something outside React in step (DOM nodes, window, document or element listeners, timers, observers, the native bridge, history or the router, a third-party widget, or a resource released on unmount) keep it, with a line comment directly above the call, no blank line in between, in the form `// Effect: <the outside thing it keeps in step, and why>` and at least three words after `Effect:`.",
            (context) => {
                const { sourceCode } = context
                const effectVariables = new Set()
                const reactObjects = new Set()
                const aliases = []
                const calls = []
                const isEffect = (node) => {
                    node = unwrap(node)
                    if (node?.type === 'Identifier') {
                        return effectVariables.has(findVariable(context, node))
                    }
                    if (node?.type === 'MemberExpression') {
                        if (
                            node.object.type !== 'Identifier' ||
                            !effectHooks.has(propertyName(node))
                        )
                            return false
                        const variable = findVariable(context, node.object)
                        return variable
                            ? reactObjects.has(variable)
                            : node.object.name === 'React'
                    }
                    if (node?.type === 'ConditionalExpression') {
                        return (
                            isEffect(node.consequent) ||
                            isEffect(node.alternate)
                        )
                    }
                    if (node?.type === 'LogicalExpression') {
                        return isEffect(node.left) || isEffect(node.right)
                    }
                    return false
                }
                // The statement that holds the call, including a wrapping export.
                const statementOf = (node) => {
                    while (
                        node.parent &&
                        !/Statement$|Declaration$/.test(node.type)
                    )
                        node = node.parent
                    return node.parent?.type.startsWith('Export')
                        ? node.parent
                        : node
                }
                // The line comments directly above the statement, each on its own line.
                const commentsAbove = (statement) => {
                    const block = []
                    let line = statement.loc.start.line
                    for (const comment of sourceCode
                        .getCommentsBefore(statement)
                        .toReversed()) {
                        const before = sourceCode.getTokenBefore(comment, {
                            includeComments: true,
                        })
                        if (
                            comment.type !== 'Line' ||
                            comment.loc.end.line !== line - 1 ||
                            before?.loc.end.line === comment.loc.start.line
                        )
                            break
                        block.unshift(comment)
                        line = comment.loc.start.line
                    }
                    return block
                }
                const hasReason = (statement) => {
                    const block = commentsAbove(statement)
                    const start = block.findIndex((comment) =>
                        comment.value.trim().startsWith('Effect:'),
                    )
                    if (start === -1) return false
                    const reason = block
                        .slice(start)
                        .map((comment) => comment.value.trim())
                        .filter(
                            (text, index) =>
                                index === 0 || !/^(oxlint|@ts-)/.test(text),
                        )
                        .join(' ')
                        .slice('Effect:'.length)
                    return (
                        reason.split(/\s+/).filter(Boolean).length >=
                        minimumEffectReasonWords
                    )
                }
                return {
                    ImportDeclaration(node) {
                        if (node.source.value !== 'react') return
                        for (const specifier of node.specifiers) {
                            const [variable] =
                                sourceCode.getDeclaredVariables(specifier)
                            if (!variable) continue
                            if (specifier.type !== 'ImportSpecifier') {
                                reactObjects.add(variable)
                            } else if (
                                effectHooks.has(
                                    specifier.imported.name ??
                                        specifier.imported.value,
                                )
                            ) {
                                effectVariables.add(variable)
                            }
                        }
                    },
                    VariableDeclarator(node) {
                        if (node.id.type !== 'Identifier' || !node.init) return
                        const [variable] = sourceCode.getDeclaredVariables(node)
                        if (variable) aliases.push([variable, node.init])
                    },
                    CallExpression(node) {
                        calls.push(node)
                    },
                    'Program:exit'() {
                        // Aliases such as `const useIsomorphicLayoutEffect =
                        // isBrowser ? useLayoutEffect : useEffect`, also chained.
                        let added = true
                        while (added) {
                            added = false
                            for (const [variable, init] of aliases) {
                                if (
                                    !effectVariables.has(variable) &&
                                    isEffect(init)
                                ) {
                                    effectVariables.add(variable)
                                    added = true
                                }
                            }
                        }
                        for (const call of calls) {
                            if (
                                isEffect(call.callee) &&
                                !hasReason(statementOf(call))
                            ) {
                                context.report({
                                    node: call.callee,
                                    messageId: 'forbidden',
                                })
                            }
                        }
                    },
                }
            },
        ),
        'no-render-scope-logic': rule(
            'This function holds handler logic in the body of a component or hook. Handler logic belongs in a method of the UI Logic that owns the state: move it there, pass the values the method needs as arguments or through the inputs option of useLogic, and have the JSX call logic.method(args).',
            (context) => {
                const owners = new WeakMap()
                const isOwner = (fn) => {
                    if (!owners.has(fn)) {
                        owners.set(fn, isComponentOrHook(context, fn))
                    }
                    return owners.get(fn)
                }
                const check = (fn, node) => {
                    if (
                        !returnsJsx(context, fn) &&
                        hasHandlerLogic(context, fn)
                    )
                        context.report({ node, messageId: 'forbidden' })
                }
                return {
                    VariableDeclarator(node) {
                        let init = unwrap(node.init)
                        if (
                            init?.type === 'CallExpression' &&
                            (init.callee.type === 'Identifier'
                                ? init.callee.name
                                : propertyName(init.callee)) === 'useCallback'
                        )
                            init = unwrap(init.arguments[0])
                        if (
                            init?.type !== 'ArrowFunctionExpression' &&
                            init?.type !== 'FunctionExpression'
                        )
                            return
                        const owner = enclosingFunction(init)
                        if (owner && isOwner(owner)) check(init, node.id)
                    },
                    FunctionDeclaration(node) {
                        const owner = enclosingFunction(node)
                        if (owner && isOwner(owner))
                            check(node, node.id ?? node)
                    },
                    JSXAttribute(node) {
                        if (
                            node.name.type !== 'JSXIdentifier' ||
                            !/^on[A-Z]/.test(node.name.name) ||
                            node.value?.type !== 'JSXExpressionContainer'
                        )
                            return
                        const fn = unwrap(node.value.expression)
                        if (!functionTypes.has(fn?.type)) return
                        let owner = enclosingFunction(fn)
                        while (owner && !isOwner(owner)) {
                            owner = enclosingFunction(owner)
                        }
                        if (owner) check(fn, node.name)
                    },
                }
            },
        ),
        // React Compiler keeps a value computed during render until one of the
        // values it reads changes. A Logic stays the same object while its data
        // changes, so render must read the state a hook subscribed to, or call
        // a Logic method with that state (or props) as an argument.
        'logic-render-reads': {
            meta: {
                type: 'problem',
                schema: [],
                messages: {
                    state: 'Do not read `{{name}}.state` during render: React Compiler keeps the first value because the Logic stays the same object. Use the state that useLogic or useLogicState returns.',
                    read: 'Do not read `{{name}}.{{property}}` during render: it is a getter or a field that can change while the Logic stays the same object, so React Compiler keeps the first value. Read the value from the state that useLogic or useLogicState returns, or call a Logic method that takes that state as an argument.',
                    call: 'Do not call `{{name}}.{{property}}()` during render without the state it depends on: React Compiler keeps the first result because the Logic stays the same object. Pass the subscribed state (or the props) it depends on as arguments, `{{name}}.{{property}}(state)`, or keep the value in the state.',
                },
            },
            create(context) {
                const { sourceCode } = context
                // Set when the file has something to check: types are slow to load.
                let services
                let checker
                const tsNode = (node) => services.tsNode(node)
                // Names that hold a Logic although their name does not say so:
                // `const { logic: notes } = useLogic(...)`, `useLogicState(notes)`.
                const named = new Set()
                // `const searchLogic = useLogic(...)` holds `{ logic, state }`.
                const hookResults = new Set()
                const remember = (set, identifier) => {
                    const variable = findVariable(context, identifier)
                    if (variable) set.add(variable)
                }
                const candidates = []
                // With type information, a name such as `logic` counts only
                // for a class instance or an untyped value, so a prop typed as
                // a plain interface (a remote, a service) is not a Logic.
                const isLogic = (identifier) => {
                    // `props.runtime.globalLogic`: only the type can tell.
                    if (identifier.type === 'MemberExpression') {
                        const node = checker && tsNode(identifier)
                        return node
                            ? extendsLogic(
                                  checker,
                                  checker.getTypeAtLocation(node),
                              )
                            : logicVariableName.test(
                                  propertyName(identifier) ?? '',
                              )
                    }
                    const variable = findVariable(context, identifier)
                    if (variable && hookResults.has(variable)) return false
                    if (variable && named.has(variable)) return true
                    const node = checker && tsNode(identifier)
                    const type = node && checker.getTypeAtLocation(node)
                    if (!type) return logicVariableName.test(identifier.name)
                    if (extendsLogic(checker, type)) return true
                    return (
                        logicVariableName.test(identifier.name) &&
                        (!!(
                            type.flags &
                            (ts.TypeFlags.Any | ts.TypeFlags.Unknown)
                        ) ||
                            !!(
                                (type.target ?? type).symbol?.flags &
                                ts.SymbolFlags.Class
                            ))
                    )
                }
                const symbolOf = (node) => {
                    const target = checker && tsNode(node)
                    return target
                        ? checker.getSymbolAtLocation(target)
                        : undefined
                }
                const propertyOf = (object, name) => {
                    const target = checker && tsNode(object)
                    return target
                        ? checker.getTypeAtLocation(target).getProperty(name)
                        : undefined
                }
                // An argument that reads a value of this render (props, the
                // subscribed state, or anything derived from them) keys the
                // compiler's cache on that value.
                const readsRenderValue = (argument, fn) => {
                    let found = false
                    walk(context, argument, (child) => {
                        if (found) return false
                        if (child.type !== 'Identifier') return
                        const parent = child.parent
                        if (
                            (parent.type === 'MemberExpression' &&
                                parent.property === child &&
                                !parent.computed) ||
                            (parent.type === 'Property' &&
                                parent.key === child &&
                                !parent.computed &&
                                !parent.shorthand)
                        )
                            return
                        const variable = findVariable(context, child)
                        const definition = variable?.defs[0]?.name
                        if (
                            definition &&
                            definition.range[0] >= fn.range[0] &&
                            definition.range[1] <= fn.range[1] &&
                            !isLogic(child)
                        )
                            found = true
                    })
                    return found
                }
                return {
                    VariableDeclarator(node) {
                        const init = unwrap(node.init)
                        if (
                            init?.type === 'CallExpression' &&
                            init.callee.type === 'Identifier' &&
                            logicOwnerHooks.has(init.callee.name) &&
                            node.id.type === 'Identifier'
                        )
                            remember(hookResults, node.id)
                        if (
                            init?.type === 'CallExpression' &&
                            init.callee.type === 'Identifier' &&
                            logicOwnerHooks.has(init.callee.name) &&
                            node.id.type === 'ObjectPattern'
                        ) {
                            for (const member of node.id.properties) {
                                if (
                                    member.type === 'Property' &&
                                    propertyName(member) === 'logic' &&
                                    member.value.type === 'Identifier'
                                )
                                    named.add(
                                        findVariable(context, member.value),
                                    )
                            }
                        }
                        // `const { state, color } = logic` reads as `logic.state` does.
                        if (
                            init?.type === 'Identifier' &&
                            node.id.type === 'ObjectPattern'
                        ) {
                            for (const member of node.id.properties) {
                                if (member.type === 'Property')
                                    candidates.push({
                                        node: member,
                                        object: init,
                                        property: propertyName(member),
                                        symbol: () =>
                                            propertyOf(
                                                init,
                                                propertyName(member),
                                            ),
                                    })
                            }
                        }
                    },
                    CallExpression(node) {
                        const [argument] = node.arguments
                        if (
                            node.callee.type === 'Identifier' &&
                            logicObserverHooks.has(node.callee.name) &&
                            argument?.type === 'Identifier'
                        )
                            remember(named, argument)
                    },
                    MemberExpression(node) {
                        if (
                            node.computed ||
                            (node.object.type !== 'Identifier' &&
                                (node.object.type !== 'MemberExpression' ||
                                    node.object.computed))
                        )
                            return
                        candidates.push({
                            node,
                            object: node.object,
                            property: propertyName(node),
                            symbol: () => symbolOf(node.property),
                        })
                    },
                    'Program:exit'() {
                        const reads = candidates.flatMap((candidate) => {
                            const fn =
                                candidate.property &&
                                renderFunction(candidate.node)
                            return fn ? [{ ...candidate, fn }] : []
                        })
                        if (reads.length === 0) return
                        if (isTypescript(context)) {
                            services = typeServices(context)
                            checker = services.checker
                        }
                        for (const candidate of reads) {
                            const { node, object, property, fn } = candidate
                            if (!isLogic(object)) continue
                            const call = node.parent
                            if (passedToRef(node)) continue
                            if (
                                node.type === 'MemberExpression' &&
                                call.type === 'CallExpression' &&
                                call.callee === node
                            ) {
                                if (
                                    !call.arguments.some((argument) =>
                                        readsRenderValue(argument, fn),
                                    )
                                )
                                    context.report({
                                        node,
                                        messageId: 'call',
                                        data: {
                                            name: sourceCode.getText(object),
                                            property,
                                        },
                                    })
                                continue
                            }
                            if (
                                memberKind(
                                    checker,
                                    candidate.symbol(),
                                    property,
                                ) === 'changing'
                            )
                                context.report({
                                    node,
                                    messageId:
                                        property === 'state' ? 'state' : 'read',
                                    data: {
                                        name: sourceCode.getText(object),
                                        property,
                                    },
                                })
                        }
                    },
                }
            },
        },
        'no-render-global-state': noRenderGlobalState({
            renderFunction,
            propertyName,
        }),
        'no-manual-memoization': rule(
            'Do not use useMemo, useCallback or memo. Pass a plain object as deps (the Logic hooks compare deps by value), pass changing values as inputs, compute derived values inline, and keep state and created-once resources in a UI Logic. React Compiler is not a correctness mechanism.',
            (context) => {
                const report = (node) =>
                    context.report({ node, messageId: 'forbidden' })
                return {
                    ImportDeclaration(node) {
                        if (node.source.value !== 'react') return
                        for (const specifier of node.specifiers) {
                            if (
                                specifier.type === 'ImportSpecifier' &&
                                memoizationMembers.has(
                                    specifier.imported.name ??
                                        specifier.imported.value,
                                )
                            )
                                report(specifier)
                        }
                    },
                    ExportNamedDeclaration(node) {
                        if (node.source?.value !== 'react') return
                        for (const specifier of node.specifiers) {
                            if (memoizationMembers.has(specifier.local.name)) {
                                report(specifier)
                            }
                        }
                    },
                    MemberExpression(node) {
                        if (
                            node.object.type !== 'Identifier' ||
                            !memoizationMembers.has(propertyName(node))
                        )
                            return
                        let scope = context.sourceCode.getScope(node)
                        while (scope) {
                            const variable = scope.set.get(node.object.name)
                            if (variable) {
                                if (
                                    variable.defs.some(
                                        (definition) =>
                                            definition.type ===
                                                'ImportBinding' &&
                                            definition.parent.source.value ===
                                                'react' &&
                                            definition.node.type !==
                                                'ImportSpecifier',
                                    )
                                )
                                    report(node)
                                return
                            }
                            scope = scope.upper
                        }
                        if (node.object.name === 'React') report(node)
                    },
                }
            },
        ),
        'no-unstable-logic-deps': rule(
            'This deps value is new on each render, so the Logic would be rebuilt on each render. Pass it through inputs.',
            (context) => {
                const check = (node) => {
                    while (typeWrappers.has(node.type)) node = node.expression
                    if (node.type === 'ObjectExpression') {
                        for (const property of node.properties) {
                            if (property.type === 'Property') {
                                check(property.value)
                            }
                        }
                    } else if (node.type === 'ArrayExpression') {
                        for (const element of node.elements) {
                            if (element && element.type !== 'SpreadElement') {
                                check(element)
                            }
                        }
                    } else if (
                        newOnEachRender.has(node.type) ||
                        (node.type === 'Literal' && node.regex)
                    ) {
                        context.report({ node, messageId: 'forbidden' })
                    }
                }
                // A const in the calling function, initialised with an object literal.
                const localLiteral = (identifier) => {
                    const callerScope =
                        context.sourceCode.getScope(identifier).variableScope
                    let scope = context.sourceCode.getScope(identifier)
                    while (scope) {
                        const variable = scope.set.get(identifier.name)
                        if (variable) {
                            const definition = variable.defs[0]
                            const init = definition?.node.init
                            return variable.defs.length === 1 &&
                                definition.type === 'Variable' &&
                                definition.parent.kind === 'const' &&
                                variable.scope.variableScope === callerScope &&
                                callerScope.type === 'function' &&
                                init?.type === 'ObjectExpression'
                                ? init
                                : undefined
                        }
                        scope = scope.upper
                    }
                    return undefined
                }
                return {
                    CallExpression(node) {
                        const [options] = node.arguments
                        if (
                            node.callee.type !== 'Identifier' ||
                            !logicHooks.has(node.callee.name) ||
                            options?.type !== 'ObjectExpression'
                        )
                            return
                        const deps = options.properties.find(
                            (property) =>
                                property.type === 'Property' &&
                                propertyName(property) === 'deps',
                        )?.value
                        if (deps?.type === 'ObjectExpression') check(deps)
                        else if (deps?.type === 'Identifier') {
                            const literal = localLiteral(deps)
                            if (literal) check(literal)
                        }
                    },
                }
            },
        ),
        // React Compiler treats an object as a ref once one of its members is
        // passed to `ref`, so every later read of that object in render
        // counts as a ref read and the compiler skips the whole component
        // (no memoization). `ref={logic.setElement}` did this to the search
        // surface on 2026-11-22.
        'no-member-ref': rule(
            'Do not pass a member of an object to `ref` (`ref={logic.setElement}`, `ref={props.inputRef}`): React Compiler then treats the whole object as a ref and skips the component. Destructure it first (`const { setElement } = logic`) and pass the local name.',
            (context) => ({
                JSXAttribute(node) {
                    if (
                        node.name.type === 'JSXIdentifier' &&
                        node.name.name === 'ref' &&
                        node.value?.type === 'JSXExpressionContainer' &&
                        node.value.expression.type === 'MemberExpression'
                    ) {
                        context.report({ node, messageId: 'forbidden' })
                    }
                },
            }),
        ),
        'no-raw-resize-observer': rule(
            'Use observeResize from @/features/core/logic/observe-resize, not ResizeObserver.',
            (context) => ({
                NewExpression(node) {
                    const { callee } = node
                    if (
                        (callee.type === 'Identifier' &&
                            callee.name === 'ResizeObserver') ||
                        (callee.type === 'MemberExpression' &&
                            callee.object.type === 'Identifier' &&
                            ['window', 'globalThis', 'self'].includes(
                                callee.object.name,
                            ) &&
                            propertyName(callee) === 'ResizeObserver')
                    ) {
                        context.report({ node, messageId: 'forbidden' })
                    }
                },
            }),
        ),
        'no-abort-signal-any': rule(
            'Use combineSignals from @app/common/features/cancellation/combine-signals instead of AbortSignal.any (iOS 16.4 support).',
            (context) => ({
                'MemberExpression[object.name="AbortSignal"]'(node) {
                    if (propertyName(node) === 'any') {
                        context.report({ node, messageId: 'forbidden' })
                    }
                },
            }),
        ),
        'no-retired-logic-imports': rule(
            'This Logic/event infrastructure was removed. Import from @app/common/features/core/logic/ or core/events/event-emitter.',
            (context) => {
                const check = (node, source) => {
                    if (typeof source !== 'string') return
                    const target = source.startsWith('@app/common/')
                        ? resolve(
                              root,
                              'common',
                              source.slice('@app/common/'.length),
                          )
                        : source.startsWith('.')
                          ? resolve(dirname(context.filename), source)
                          : undefined
                    if (!target) return
                    const normalized = target.replace(/\.[cm]?[jt]sx?$/, '')
                    if (
                        retiredPaths.some(
                            (path) =>
                                normalized === path ||
                                normalized.startsWith(`${path}/`),
                        )
                    )
                        context.report({ node, messageId: 'forbidden' })
                }
                return {
                    ImportDeclaration: (node) => check(node, node.source.value),
                    ExportNamedDeclaration: (node) =>
                        check(node, node.source?.value),
                    ExportAllDeclaration: (node) =>
                        check(node, node.source.value),
                    ImportExpression: (node) => check(node, node.source.value),
                    'CallExpression[callee.name="require"]': (node) =>
                        check(node, node.arguments[0]?.value),
                }
            },
        ),
        'no-legacy-logic-api': rule(
            'Legacy Logic APIs are removed: use constructor initialState, the inputs option of useLogic, registerCleanup/listen, and events.emit or emitDetached.',
            (context) => {
                const { ownerIsLogic, visitors } = logicClasses()
                const check = (node) => {
                    if (
                        legacyMembers.has(propertyName(node)) &&
                        ownerIsLogic(context, node)
                    ) {
                        context.report({ node, messageId: 'forbidden' })
                    }
                }
                return {
                    ...visitors,
                    MethodDefinition: check,
                    PropertyDefinition: check,
                    MemberExpression: check,
                }
            },
        ),
        'no-manual-logic-inputs': rule(
            'Inputs reach a Logic only through the inputs option of useLogic; read them in the Logic from this.currentInputs and react in onInputsChange.',
            (context) => {
                const { ownerIsLogic, visitors } = logicClasses()
                const inCoreLogic = coreLogicPaths.some((path) =>
                    context.filename.startsWith(`${path}/`),
                )
                const checkMember = (node) => {
                    if (
                        manualInputSetter.test(propertyName(node) ?? '') &&
                        ownerIsLogic(context, node)
                    ) {
                        context.report({ node, messageId: 'forbidden' })
                    }
                }
                return {
                    ...visitors,
                    CallExpression(node) {
                        if (node.callee.type !== 'MemberExpression') return
                        const name = propertyName(node.callee)
                        if (
                            manualInputSetter.test(name ?? '') ||
                            (name === 'receiveInputs' && !inCoreLogic)
                        ) {
                            context.report({ node, messageId: 'forbidden' })
                        }
                    },
                    MethodDefinition: checkMember,
                    PropertyDefinition(node) {
                        if (
                            node.value?.type === 'ArrowFunctionExpression' ||
                            node.value?.type === 'FunctionExpression'
                        )
                            checkMember(node)
                    },
                }
            },
        ),
    },
}
