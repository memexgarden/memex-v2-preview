// no-render-global-state: render reads state that lives outside React only
// through a subscription.
//
// The UI context (`useUIContext()`) keeps one value object, and its
// `globalState` getter reads the live state. A store or controller outside
// React (the search selection controller, an external store) also keeps one
// object while its data changes. A render that reads either would neither
// update nor be fresh under React Compiler, and a context that changed with the
// state would rerender every consumer. Callbacks such as useSyncExternalStore's
// getSnapshot, handlers, effects and Logic methods may read them.

// `getSnapshot()`, `getStateSnapshot()`, `getResultsListSelectionSnapshot()`,
// `getState()` and the like.
const snapshotGetter = /^(?:get\w*Snapshot|getState)$/

/**
 * @param {{ renderFunction: (node: unknown) => unknown, propertyName: (node: unknown) => unknown }} helpers
 */
export function noRenderGlobalState({ renderFunction, propertyName }) {
    return {
        meta: {
            type: 'problem',
            schema: [],
            messages: {
                forbidden:
                    'Do not read `globalState` from the UI context during render: the context value stays the same object while the global state changes, so this render would not update. Observe it with `useLogicState(globalLogic)` and read the fields you need. Handlers and Logic methods may read it.',
                snapshot:
                    'Do not call `{{name}}()` during render: the store or controller stays the same object while its data changes, so this render neither updates nor stays fresh under React Compiler. Subscribe instead: `useLogicState(logic)` for a Logic, `useSearchSelectionValue(controller, (s) => s.x)` for the search selection, `useSyncExternalStore(store.subscribe, () => select(store.getSnapshot()))` for another store. Handlers, effects and callbacks may call it.',
            },
        },
        create(context) {
            const report = (node) => {
                if (renderFunction(node))
                    context.report({ node, messageId: 'forbidden' })
            }
            return {
                'MemberExpression[computed=false][property.name="globalState"]':
                    report,
                'ObjectPattern > Property[key.name="globalState"]': report,
                CallExpression(node) {
                    const callee = node.callee
                    if (callee.type !== 'MemberExpression') return
                    const name = propertyName(callee)
                    if (
                        typeof name !== 'string' ||
                        !snapshotGetter.test(name) ||
                        !renderFunction(node)
                    )
                        return
                    context.report({
                        node,
                        messageId: 'snapshot',
                        data: { name: context.sourceCode.getText(callee) },
                    })
                },
            }
        },
    }
}
