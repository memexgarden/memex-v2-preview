# Frontend logic

For UI Logic classes, LogicPlugins, background modules, content scripts, global
UI state, Services and Storage in `client/` (including
`client/touchpoints/mobile/`) and `common/`. UI work also obeys this gate.

## Gate

1. Use `useLogic({ LogicClass, deps, inputs })`. Deps are a plain object that
   the hook compares by value. Changing values and callbacks go in `inputs`;
   the Logic reads `this.currentInputs` and reacts in `onInputsChange`. Never
   push inputs from a component or an effect: a changed dep resets the Logic.
2. No `useMemo`, `useCallback` or `memo` in product code. React Compiler is not
   a correctness mechanism.
3. Render reads only the state from `useLogicState`, props and arguments. Never
   `logic.state`, a Logic getter, a snapshot getter (`getSnapshot()`,
   `getState()`) or `useUIContext().globalState`: those reads go stale.
4. An effect only keeps something outside React in step, with an
   `// Effect: <outside thing>` comment directly above it. Handler logic goes
   in a Logic method that the JSX calls.
5. Async Logic work checks `this.signal.aborted` after each `await`, but a
   user's write finishes even after unmount (Rule W).
6. UI Logic reaches persistence only through a background module and Storage,
   and outside APIs only through a Service. A Logic never depends on another
   Logic; use plugins or typed events.
7. Every async operation hooks into the error system: in UI Logic
   `this.deps.bgModules.errorHandling.events.emitDetached({ type: 'captureError', error, options: { context, errorClass } })`,
   in background code `services.errorHandling.captureError(...)`, in backend
   code `captureBackendSentryException(...)`. `executeTask` only records the
   failure in state, so capture it there explicitly and show it to the user.
   No failure may go unnoticed by us or the user.

Lint rules enforce part of this gate: `memex-logic/no-manual-logic-inputs`,
`memex-logic/no-manual-memoization`, `memex-logic/logic-render-reads`,
`memex-logic/no-render-global-state`, `memex-logic/effect-needs-reason`,
`memex-logic/no-render-scope-logic` and `memex-logic/no-unstable-logic-deps`.

## UI Logic

Use `useLogic({ LogicClass, deps, inputs })` from `@/features/core/logic/use-logic`
and `FrontendLogicProps` from `@/features/core/logic/types`. Constructors take one
deps argument. Pass deps as a plain object; the hook compares it by value, and
a changed value resets the instance. Keep functions and objects that are new
on each render out of deps. Do not use `useMemo` in product code. Pass values
that change, callbacks included, as the `inputs` option, never inside deps: the
constructor receives them as `deps.initialInputs`, and after each commit the
hook hands the new ones to the Logic. The Logic reads `this.currentInputs` and
reacts in `onInputsChange(previous)`. Components never call input setters and
never use an effect to push values into a Logic (lint rule
`memex-logic/no-manual-logic-inputs`). Use `initialInputs` instead only when
the Logic must see the first render's values alone.
React Compiler is not a correctness mechanism. Observe a Logic or a plugin
with `useLogicState(logic)`: it records each field that render reads and
re-renders only when one of them changes. Pass the state it returns to render
helpers.
Render reads only subscribed state, props and arguments: never `logic.state`,
a Logic getter or a field that changes, or a Logic method called without the
state it depends on (lint rule `memex-logic/logic-render-reads`).
Render never calls a store's or controller's snapshot getter
(`getSnapshot()`, `getStateSnapshot()`, `getState()`): subscribe with
`useLogicState`, `useSearchSelectionValue` or `useSyncExternalStore` (lint rule
`memex-logic/no-render-global-state`).
The UI context (`useUIContext()`) stays one object while the global state
changes, so render never reads its `globalState`: observe it with
`useLogicState(globalLogic)` and read only the fields it shows, never the
whole state or the whole content cache (lint rule
`memex-logic/no-render-global-state`). Async work in a Logic checks
`this.signal.aborted` after each `await`, because a closed Logic ignores
`setState`.

The owner's rule: effects are a last resort. An effect only keeps something
outside React in step (DOM, listeners, timers, observers, the native bridge, the
router, or a resource held until unmount) and carries a comment naming that
outside thing. Compute derived values in UI Logic selectors, respond to user actions in
Logic methods, and load data in the Logic.
Before keeping an effect, try in order: compute it in a UI Logic selector; do it in the
Logic method that handles the action or state change; reset on an input change
in `onInputsChange` (or with a `key`); load data in the Logic (`onInitialize`,
`executeTask`, `onInputsChange`); start or stop a Logic with `onInitialize`,
`registerCleanup` or `onCleanup`; move a latest-value ref's callback into the
Logic. A kept effect has the comment on the line directly above it, for example
`// Effect: window resize listener keeps the measured width in step` (lint rule
`memex-logic/effect-needs-reason`). Handler logic (an `await`, `try`, loop,
several branches or more than three statements) belongs in a Logic method, and
the JSX calls `logic.method(args)` (lint rule `memex-logic/no-render-scope-logic`).

Mount `FrontendAppProvider` with the Memex App from `client/src/features/app-runtime/`.
Expo native screens use `useNativeLogic` beneath `NativeLogicProvider`; Expo DOM
components use frontend ownership. Use project cancellation helpers in
`common/src/features/cancellation/` and `LogicWithRPC` for RPC Logics.

See the [architecture guide](../../agents/code-architecture.md#logic-and-event-infrastructure) and [optimistic UI](../../agents/optimistic-ui.md).
The template component gallery is `/components`.

## Lifecycle and async contracts

- A survivable initialization failure must not reject: a rejected
  `onInitialize` closes the Logic for good.
- `executeTask` records a task failure in state; it does not throw it and it
  does not report it. Capture the failure explicitly (gate rule 7).
- Rule W keeps user writes and write queues running after unmount.
  Cancellation signals stop reads, not writes.
- Each Logic instance owns its own plugin instances and state. Subscribe to a
  plugin with `useLogicState(logic.plugins.name)` and pass the subscribed
  state to render helpers instead of letting them read hidden `this.state`.

## Read when it applies

- Class roles, layers, dependency flow, tasks, cancellation, events and file
  layout: [Architecture](../../agents/code-architecture.md). Read it before you add a
  class, move a file or add a dependency between features.
- The full UI Logic reference of the template:
  [`docs/agents/ui-logic.md`](../../agents/ui-logic.md).
- An action that changes data: [optimistic UI](../../agents/optimistic-ui.md).
- New or changed async work: [Effect operations](../../agents/effect.md).
- One cached result from the state of more than one Logic, plugin or reader:
  [derived values](../../agents/ui-derived-values.md).
- Code under `client/src/features/dashboard/` or the in-page sidebar: the
  `AGENTS.md` in that folder.
- Feature flags: [`common/src/features/feature-flags/AGENTS.md`](../../../common/src/features/feature-flags/AGENTS.md).
