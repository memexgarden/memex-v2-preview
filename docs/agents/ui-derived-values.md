# Derived values in UI Logic

## Choose the place of a calculation

- In render, compute cheap local values from props or hooks. React Compiler
  caches them until inputs change. Use render when no code outside the component
  needs the result. Avoid Logic method calls.
- Use [`this.select`](ui-logic.md#selectors) for React-only results from one
  Logic.
- Use `derived` from `common/src/features/core/logic/derived.ts` for multiple
  sources, non-React readers or expensive shared work. Never duplicate a result
  in state.

## Define and read

Define once in a Logic field after dependencies and plugins exist. Creating
values in render or per call duplicates caches and subscriptions.

```ts
readonly visibleItems = derived({
  sources: [this, this.deps.items],
  compute: (state, items) =>
    items.list.filter((item) => item.name.includes(state.query)),
});
```

React reads `useLogicState(logic.visibleItems)`. Lint misses direct `.read()` in
render. Outside React use `.read()` and `.subscribe(listener)`.

`compute` receives Logic, plugin and reader states or derived results in source
order. Keep it synchronous and pure. Read only its arguments. Changes to values
read from elsewhere, such as `this.currentInputs`, cannot trigger recomputation.
Copy required inputs to state in `onInputsChange`. Use tasks for async work.

## Cache and subscriptions

`read()` shares a current result even without listeners. Source and result
comparisons use `Object.is`. Each changed state object triggers calculation. To
isolate one field, derive that field first. Supply `equals` to retain the old
result for equivalent new objects.

Subscriptions start with the first reader and stop with the last. React
subscribes after commit. Each changed result calls listeners once, even across
multiple paths. A calculation failure notifies subscribers and throws on
`read()`. It never escapes the source's `setState`.

Source cleanup removes listeners. Across restarts, all subscribers must leave
before a new subscription restores notifications. Hooks unsubscribe on Activity
hiding or unmount.

## Test

In Logic tests without React, verify `read()`, count notifications for changed
and unchanged results and check freshness after the final unsubscribe.
