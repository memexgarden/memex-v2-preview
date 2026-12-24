# UI Logic in React

The owning component or provider calls `useLogic` from
`features/core/logic/use-logic.ts` under the App provider. It constructs Logic
during render, initializes after commit and cleans up on unmount. Keep
constructors and plugin factories pure because React may discard renders. Other
components only subscribe. Never replace state methods. Initialization and
cleanup failures reach `onError` or the logger.

```tsx
const { logic } = useLogic({
  LogicClass: ProfileFormLogic,
  deps: { services: app.services, userId },
  inputs: { name, onSaved },
});
```

## Dependencies and inputs

`useLogic` returns `{ logic, state }`. Changing `LogicClass` or `deps` replaces
the instance and cleans up its predecessor. Pass a plain object literal. The
hook compares plain objects recursively by key regardless of order, arrays by
length and ordered entries, and other values by identity.

- Keep dependencies stable. Pass `app.api` because reading `app.api.me` creates
  an object each time. `stack/logic-deps` rejects functions, constructors, JSX
  and calls except those returning strings, numbers or booleans. In development,
  ten consecutive creations less than a second apart produce a warning. Check
  `changedDeps`.
- Put changing props and callbacks in `inputs`. For first values only, use
  `initialInputs` instead. Both supply `deps.initialInputs` to the constructor.
  Choose only one. Neither causes replacement.
- Only the hook supplies changing inputs. Components must avoid setters and
  effects that push inputs. It calls `receiveInputs()` after commit before paint
  (`architecture/logic-inputs`). Read `this.currentInputs` in Logic. Override
  `onInputsChange(previous)` for changed keys or values (`Object.is`). Cleanup
  suspends inputs until restart.
- Behind the session gate, read `useSignedInUser()`, inject required fields and
  get session events from `useGlobalReader("auth").events`.

## Render subscriptions

Render props and subscriptions in `.tsx`. Keep calculations and handlers in
Logic in `.ts`. React Compiler memoizes components and rejects rule violations
at build time. `stack/no-component-state` prohibits `useMemo`.

`useLogicState(logic)`, `useLogic` and `useGlobalPlugin` return tracked state.
The proxy records nested reads for the component lifetime, including reads
skipped on later renders. Only changes to read fields cause renders. Reading
`user.name` ignores email changes. No reads means no subscription updates.

After commit, handlers and effects can add reads only at the root or in objects
already inspected during render. An object passed through untouched, such as a
map in `inputs`, still triggers updates as a whole. Handlers see the last
render. Read other fields through Logic methods to avoid stale values in
uncompiled components. Preserve unchanged object identities in Logic. Across
components compare IDs because proxies differ.

Give context consumers the Logic instance alone, as in `ErrorTrackingProvider`
and `GlobalLogicProvider`. Each consumer subscribes separately. Passing hook
results, state or derived data through context updates every consumer and
violates `stack/context-logic-state`.

Subscribe in render. Reading or destructuring `logic.state` or calling Logic
methods directly can return stale values. `stack/logic-render-reads` recognizes
`logic`, names ending in `Logic` and hook results. A keyed selector call inside
`useLogicState` only binds a key. Handlers and effects can call Logic methods.

## Selectors

Define each selector once. Read only its state and key.

```ts
readonly hasResults = this.select(state => state.results.length > 0)
readonly sortedResults = this.select(state => state.results, sortResults)
readonly isSelected = this.select(
  (state, id: string) => state.selectedIds.has(id),
  { keyed: true },
)
```

```tsx
const hasResults = useLogicState(logic.hasResults);
const sortedResults = useLogicState(logic.sortedResults);
const selected = useLogicState(logic.isSelected(id));
```

Readers share results per Logic, selector and key until the last reader leaves.
Writes check every active key. Results use `Object.is` unless you supply
`{ equals }`.

Use direct selectors for cheap work. For costly calculations provide one input
reader or an array. Only input changes by `Object.is` trigger work. For
conditional reads, `{ track: true }` tracks accessed fields at extra cost per
write. Return plain data from tracked selectors. Use explicit inputs when
classes, maps, sets or callbacks need original state objects. Use
[derived values](ui-derived-values.md) for multiple sources.

## Effects and handlers

Before using a React effect, try these in order.

1. Read props or derived state.
2. Handle the action or state change in Logic.
3. Reset in `onInputsChange` or change the component `key`.
4. Load in `onInitialize`, `executeTask` or `onInputsChange`.
5. Manage resources through `onInitialize`, `registerCleanup` or `onCleanup`.
6. Move callbacks kept current by refs into Logic.

Reserve effects for external resources such as DOM nodes, timers, listeners,
observers or the router. Directly above each effect, name the resource and
reason in at least three words after `// Effect:` (`stack/effect-reason`).

Keep component and hook handlers short, e.g. `() => logic.save(id)`. Use
arguments or `this.currentInputs` in Logic. `stack/render-handler-logic` flags
waits, try blocks, loops, multiple conditionals or switches, and handlers over
three statements. Lint denies warnings. For necessary exceptions such as
presentation-only parts, explain the disable comment.

## Cleanup and restart

Only `useLogic` or a test calls `initialize()`. Calling `this.initialize()` can
restart work after cleanup (`architecture/logic-self-initialize`). To wait for
startup, set a flag or promise in `onInitialize` and clear it during cleanup.

Hiding an ordinary `<Activity>` disconnects effects. Cleanup aborts the signal,
disables `setState`, runs registered callbacks, `onCleanup` and plugin cleanup,
and restores interrupted tasks' previous fields. Late completions record
nothing. Showing it restarts the same instance with retained state, fresh signal
and current inputs. Restart all stopped work in `onInitialize`. Unmount ends
ownership. [Kept routes](#keep-alive-routes) defer cleanup.

Capture the signal before waiting. After restart, `this.signal` belongs to the
new run and state accepts writes again.

```ts
const signal = this.signal;
await this.deps.notes.ensureNote(this.deps.noteId);
if (signal.aborted) {
  return;
}
this.currentInputs.onLoaded(
  this.deps.notes.state.openedNotes[this.deps.noteId],
);
```

After a wait, check the captured signal before invoking dependencies, input
callbacks, events or navigation. Return or throw on abort, put the call in
the active branch or call `signal.throwIfAborted()`. A read of `.aborted`
alone does not guard the call. Pass the signal to cancellable reads.
Keep it out of [submitted writes](effect.md#interruption-and-submitted-writes)
and check it before later page actions. Explain any required exception on
the line that must run after cleanup. `pnpm run lint` denies warnings.

The rule checks each client class that extends `Logic`, `LogicPlugin` or a class
whose name ends with `Logic`. In `ui/` folders it also checks a class with
another base class that extends `Logic` in the project. It follows the base
class through imports, path aliases and re-exports, so a new base class needs no
setting. In other folders, such as `logic/`, it does not follow the base class,
because a background Logic has no page that closes. It cannot follow a base
class from an outside package or a call such as `extends withRpc(Logic)`.

A UI Logic can delegate async work to an operation function in another file.
Keep that file in `ui/` with the Logic. The rule checks such a function in the
same way as the class, also when it is in `utils/`. The function must take the
signal explicitly, as a `signal` parameter, a `signal` property or
`getSignal()`. The rule finds outside calls by the names `deps`, `inputs`,
`currentInputs`, `getInputs()` and `events`, so keep these names. It also
reports a function that takes `setState`, `getState`, `currentInputs` or
`getInputs()` without the signal, when that function calls outside the Logic
after a wait. A function that takes only `deps` is not checked.

`architecture/logic-signal` checks `await`, `for await`, `yield*`, Promise
callbacks and common Effect continuations such as `flatMap`, `map` and `tap`.
It follows local constants, destructured signals and request options such as
`{ init: { signal } }`. By default it accepts a fresh signal lookup after a
wait for compatibility. A restart can make that lookup unsafe.

The rule looks at each wait on its own. A wait needs no check when its branch
always returns or throws, or checks the signal and then returns or throws. A
check that ends with `break` or `continue` counts only for calls after it in
the same loop. A wait in `try` can fail and run on to `catch`, so check the
signal there too.

A signal counts when it comes from the owner of the work:

- `this.signal`, and `this.deps.getSignal()` in a class that extends a
  `Plugin` class
- `start()` of a `LatestRequest` that this file creates with one of these
  signals
- `signal` or `getSignal()` of the context of an operation function
- a parameter with the type `AbortSignal`, or with a type in this file that
  has a required `signal: AbortSignal`

The rule does not follow the type of another parameter to its file. Pass the
signal of such an object as its own parameter.

To migrate, capture the signal before the first wait, then set
`"architecture/logic-signal": ["error", { "strict": true }]` in the lint
configuration and run `pnpm run lint`. Strict mode rejects late lookups and
checks dependency aliases even when the call has no direct `await` or
`yield*`. Check whether each alias holds a dependency or local data.

Review the first request, signal forwarding inside helpers, mutable options,
dynamic property names and callbacks from other files. The rule cannot
prove which requests support cancellation or when a command took ownership.
It treats a dependency call in a Promise factory yielded directly inside
`Effect.uninterruptible(Effect.gen(...))` or
`Effect.gen(...).pipe(Effect.uninterruptible)` as part of the command. It
still checks waits inside the factory and later page callbacks.

The example shows existing Promise code moved out of a Logic. New async work
follows [Effect for async work](code-architecture.md#effect-for-async-work).

```ts
export async function searchTags(
  ctx: Pick<TagPickerContext, "deps" | "setState" | "getSignal">,
  query: string,
): Promise<void> {
  const signal = ctx.getSignal();
  const results = await ctx.deps.tags.search({ query });
  if (signal.aborted) {
    return;
  }
  ctx.deps.recentSearches.add(query);
  ctx.setState({ results });
}
```

## Global UI state

`GlobalLogicProvider` in `main.tsx` owns `GlobalLogic` from
`features/core/ui/global-logic.ts` above the router. It injects App as `deps`.
Only its plugins hold state, each with a separate subscription. Keep session
state and server data that users return to in these plugins.

### The plugin list

Register each `*-global-plugin.ts` in the composition root
`features/core/ui/global-plugins.ts`. `defineGlobalPlugins` requires a `reader`
and, except for `auth`, `reset()`.

### Hooks

- Components use `useGlobalPlugin(name)` for tracked state and methods.
- Inject `useGlobalReader(name)` into local Logic without subscribing the
  component. Tests pass `global.plugins.<name>.reader`.
- Only error boundaries use the function from `useResetGlobalData()`.

### Readers

`createReader` in `features/core/logic/global-reader.ts` freezes an object
exposing `state`, `subscribe`, `events.listen` and selected load and write
methods. Export its type through the feature's `types.ts`. Local Logic and
nonglobal plugins cannot import global plugin files.

Local Logic writes only through readers in its own task. Show errors locally.
The plugin [updates immediately](optimistic-ui.md) and applies
[server changes](ui-server-data.md#writes-return-their-changes) on success. On
failure it rolls back and rethrows. Wait for server-generated IDs. Ignore writes
overtaken by reset.

### Reset

When the user changes, `GlobalLogic` resets every plugin except `auth` to fresh
state. `resetData()` does the same on demand. Both boundaries call it in
`beforeReset`. The outlet also calls it on leaving a failed page to discard bad
cached data.

### Server data

See [server data ownership](ui-server-data.md) for local and global loads.

## Keep-alive routes

`KeepAliveOutlet` from `features/core/ui/keep-alive-outlet.tsx` replaces
`Outlet` for signed-in pages. It retains five routes with state and window
scroll position using hidden Activities.

- Keys include path and query. For query-driven controls, set `routeKey` to path
  only to update the existing page. Each route retains its own location for
  `useParams` and `useLocation`.
- Eviction drops the least recently shown route. Use `replace` to finish a flow
  and discard the departing route. Close or Back returns through `navigate(-1)`
  to avoid duplicate entries.
- `KeepAliveScopeLogic` delays cleanup until eviction. `useLogic` reports
  visibility through `isActive` and `onActiveChange(active)`. Logic informs
  plugins. Before each poll, `await this.whenActive()` and check the signal.
- Hidden routes retain cache holds and receive reader updates. React renders
  them at low priority but disconnects effects, including listeners and
  shortcuts. Restore titles and focus in effects when the route shows. Inner
  scroll positions reset under `display: none`.
- Hidden DOM remains. Prefer `getByRole` in tests because text and label queries
  can match hidden elements. Use `useId()` for form and accessibility references
  because multiple pages can show the same record.

## Error boundaries

The outlet boundary keeps the header usable and clears on navigation. The app
boundary covers the entire tree. Add boundaries only for independent failures.
The root logs render defects. Boundaries report through UI Logic,
[reset data](#reset) before retries and resolve reports after recovery.
