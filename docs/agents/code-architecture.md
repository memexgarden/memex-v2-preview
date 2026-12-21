# Code architecture

Use this guide when you write, change or move code, or decide where business logic belongs.

This document starts from the template's version. Memex adds the rules of its
own runtimes: the Background layer of the web extension, the extension
messaging transport, and Expo native screens. Memex leaves out the template's
HTTP server stack (the first-party API client, `AppError`, `validator()`, and
the startup of a long-running server), because Memex does not use it.

## Class roles

Class names signal responsibility:

- Service class (e.g., `FooService`): thin wrapper around a stateful or I/O-based external service, API, SDK, or platform capability. Pure utility packages do not need Service wrappers. Each Service has an interface named after the capability, `FooServiceInterface`, and one or more implementations named after what backs them, such as `BetterAuthService`, `SupabaseAuthService`, or `FakeAuthService`. Other code depends only on the interface. Keep vendor types and details inside the implementation, so another one can replace it behind the same interface.
- Storage class (e.g., `FooStorage`): thin persistence abstraction with query and data-mapping logic only. A feature has one Storage class for all its tables, not one class for each table. Persistence includes databases, database RPCs, object storage, browser storage, IndexedDB, AsyncStorage, secure storage, caches, cookies, and local files used as application data.
- UI Logic class (e.g., `FooLogic`): frontend state, UI behavior, and business logic. A Logic class may be stateless; state features are available but not required. Exists to hold **all** non-presentational logic for a part of the UI.
- Background Logic class (e.g., `FooBackground`): business logic that UI Logic classes reach through a remote interface. It runs in the background service worker in the web extension, and on the main thread in runtimes without that worker boundary. Use it for behavior that must not be tightly coupled to one UI component, and for all workflows that use Storage.
- Backend Logic class (e.g., `FooLogic`): backend business logic. Backend code does not need the UI/Background distinction.

LogicPlugin classes encapsulate a reusable slice of state and the methods that
act on it. They are not limited to UI Logic classes. Many Logic classes may use
the same LogicPlugin class, but each Logic instance must receive its own
LogicPlugin instance and its own plugin state, except a global plugin. A LogicPlugin must not depend on
another LogicPlugin or on a Logic class. Create each plugin instance through its
consuming Logic's `plugins` factory.
LogicPlugin extends Logic, so both share one state and lifecycle API; a LogicPlugin cannot own plugins.

A global plugin is a LogicPlugin of `GlobalLogic`, in `*-global-plugin.ts`,
with one app-wide instance, a `reader`, and `reset()` (not `auth`).
[UI Logic in React](ui-logic.md#global-ui-state) has the rules.

Service and Storage classes may hold injected clients and technical handles needed
for their boundary. They must not own application or product state, and must
not collect business rules. Logic and LogicPlugin classes own both.

Name each role class's file after the class: `FooLogic` in `foo-logic.ts`,
`FooPlugin` (a LogicPlugin) in `foo-plugin.ts`, `FooStorage` in
`foo-storage.ts`, and each Service implementation in `<name>-service.ts`.

Implement Logic, LogicPlugin, Service, and Storage boundaries as classes. UI
components and shared utility functions do not need to be classes. Expose
interfaces where implementations must be replaceable.

### Core Services

A Core Service is a Service that classes in every layer need. The logger and
the frontend capture channel are Core Services. Each has one interface and
implementations named after what backs them. Two rules differ:

- Any Service, Storage, Logic, or LogicPlugin class, and any handler or
  middleware, may depend on a Core Service's interface. No other rule lets a
  Service or a Storage class depend on a Service.
- A Core Service depends on no other class. That includes other Core Services.
  If two must work together, a composition root combines them.

Keep the set small. A Service is a Core Service only when both hold:

- Classes in more than one layer need it.
- It carries no product behavior. A caller reports to it or reads a plain value
  from it, and no business decision depends on which implementation runs.

A Core Service's interface and implementations live in the `core` feature, in
`common` when both workspaces use them. Each workspace lists its Core Services
in the `CoreServices` interface in its `core/types.ts`. A composition root
constructs them first and passes each one to the classes that need it: to a
Logic class in `deps.services`, and to a Service or Storage class as a field of
that class's own `deps`.

## File organization

All workspaces in the monorepo should follow feature-first organization of files. A feature could be both a concrete (user-facing) feature of the app, or a more abstract (developer-facing) feature.

### Main subdirectories inside a feature directory

This list is not exhaustive. Put other feature-local files in the directory that
best matches their responsibility.

- `src/features/<feature>/services/`: Service classes related to feature X
- `src/features/<feature>/background/`: Background Logic classes, their LogicPlugins, and their remote interface types related to feature X
- `src/features/<feature>/logic/`: Backend Logic classes and their LogicPlugins related to feature X. In the frontend, only `features/core/logic/` uses this directory, for hooks and helpers that UI Logic classes in every feature share; a feature's own UI Logic lives in `ui/`
- `src/features/<feature>/storage/`: Storage classes related to feature X
- `src/features/<feature>/ui/`: UI components, UI Logic classes, and their LogicPlugins related to feature X
- `src/features/<feature>/utils/`: re-usable utility functions that might be used by multiple other parts of the feature X
- `src/features/<feature>/functions/`: backend function handlers related to feature X. The template names this directory `handlers/`; Memex keeps `functions/`.
- `src/features/<feature>/scripts/`: command-line entry points related to feature X
- `src/features/<feature>/workers/`: modules that run on a thread of their own, such as a browser Web Worker. A worker module is not a Service class. A Service of the feature starts it and exchanges messages with it, and tests use a fake of that Service

A LogicPlugin lives in the same layer directory as the Logic classes that consume
it. If Logic classes in different runtime layers need the same stateless behavior,
extract shared utility functions instead of sharing a stateful LogicPlugin across
those layers.

Utility functions shared by features in one workspace belong in that workspace's `src/features/core/utils/`. Code shared by workspaces belongs in `common`.

### Layout of `src/`

Every source file lives in a feature directory under `src/features/`. The only
exception is an ambient declaration file (`*.d.ts`). Do not add other files or
directories at the top of `src/`. The entry point of each client runtime (web,
extension, mobile, Obsidian) lives outside `src/`, in
`client/touchpoints/<runtime>/`.

`features/core/` holds the infrastructure that every feature builds on:

- `types.ts`: the App type and its Storage, Service, and Logic collections.
- `tests/`: the test composition root and shared test fixtures.
- `logic/`: shared Logic props types and helpers. In the frontend this includes
  the hooks that own and observe UI Logic.
- `services/`: the Core Services.
- Frontend `ui/`: the route table, the App provider, the error boundary,
  `GlobalLogic` and its plugin list, and global styles.

The frontend's live composition roots are the factories in
`features/app-runtime/`. With the test root, they are the only frontend
modules that construct Storage, Service, and Logic instances across features.

Product code that two features need does not go in `core`. Name a shared
feature for it. Each feature may import a shared feature, and a shared feature
imports only `core`.

Put useful tests beside their code as `<file>.test.ts`; no file needs a paired
test. Cross-feature tests and shared fixtures live in `features/core/tests/`.
New black box tests live in `testing/e2e/` (`scenarios/`, `page-objects/`,
`fixtures.ts`, `black-box-coverage.json`).
[Testing](testing.md) defines each layer.

### `common` workspace

`common` exposes modules that other workspaces may import. Its features live in
`common/src/features/<feature>/` and follow the same feature directory layout.
Expose a shared module through an explicit package subpath export in
`common/package.json` when another workspace needs to import it. Apart from
imports from `common`, workspaces do not import from each other.

## Logic and event infrastructure

Import these modules through their public package subpaths:

- `Logic`, `TaskState`, `TaskFieldErrors`: `@app/common/features/core/logic/logic`
- `LogicPlugin`: `@app/common/features/core/logic/logic-plugin`
- `EventEmitter`, `Unsubscribe`: `@app/common/features/core/events/event-emitter`
- the logger interface: `@app/common/features/core/services/types`
- `LatestRequest`: `@app/common/features/cancellation/latest-request`
- `combineSignals`: `@app/common/features/cancellation/combine-signals`
- `useLogic`: `@/features/core/logic/use-logic`
- `useLogicState`: `@/features/core/logic/use-logic-state`
- `FrontendLogicProps`: `@/features/core/logic/types`
- `LogicWithRPC`: `@/features/web-extension-rpc/stateful-logic/logic`

[UI Logic in React](ui-logic.md) has the rules for a UI Logic in a component:
deps and `inputs`, effects, render reads, memoization, and `<Activity>`.

Feature constructors take one `deps` argument and call
`super({ deps, initialState, plugins })`. `FrontendLogicProps` selects the App's
storage, services and API dependencies; an empty selection still needs
`{ storage: {}, services: {}, api: {} }`. The App's `api` holds the Background
remote interfaces (`api.background`). A Logic that calls a Background module
over RPC extends `LogicWithRPC`; keep its transport and its RPC cancellation.

Mount `FrontendAppProvider` from `@/features/core/ui/frontend-app-context` above
all DOM Logic owners. Give it the Memex App that the factories in
`client/src/features/app-runtime/` create one time. Start the App in browser
setup, never during SSR, and dispose it at runtime teardown. Public
compositions expose only public capabilities. For Expo native screens, use
`useNativeLogic`, `useNativeLogicInstance`, and `useNativeLogicValue` from
`~/features/core/logic/use-native-logic`, beneath `NativeLogicProvider` with
the native diagnostic logger. Expo DOM components use the frontend hook and
provider. Native ownership follows the same one-argument constructor and the
same deps-by-value contract.

Logic and LogicPlugin expose a stable state snapshot as `state` and notify
`subscribe()` listeners after a state change. Replace changed state with
the protected `setState()`; do not mutate a snapshot in place. Other code
changes state by calling the Logic's methods. Each plugin's state is observed
separately from its consuming Logic's state.

Keep Logic state flat: one top-level field per value, such as `userName`, not a
nested `user` object. `setState()` merges and compares only top-level fields, so
changing one value inside a nested object needs a copy of the object, and the
object always counts as changed. Nest only collections, such as a list of
records, and values that are always replaced as a whole.

Run async Logic work through protected `executeTask()` by default, with
[Effect factories](#effect-for-async-work).
[Optimistic UI](optimistic-ui.md#task-state) has the task state rules. Also:

- An early normal return counts as `success`. Effect interruption restores the
  previous state.
- Use `runTask` (`@app/common/features/core/logic/logic-task`) directly only
  for replacement reads with `LatestRequest.start()` or interruptible viewer
  stream waits scoped to their own signal. Pass that signal, ignore stale
  results, and reset stale `running` state on restart.

`emit` calls every listener, waits for all of them, and rejects with an
`AggregateError` if any listener throws or rejects. Await it when the caller
needs the outcome. `emitDetached` returns at once and drops the failures.

Do not await `cleanup()` from the same Logic or LogicPlugin's `onInitialize()`.
Initialization waits for `onInitialize()`, and cleanup waits for initialization.
Awaiting cleanup from that hook would create a wait cycle. An external caller may
still call cleanup during initialization; cleanup waits for initialization to
settle before it runs. Initialization then stops early and `initialize()`
rejects with `InitializationCancelledError`.

A rejected `initialize()` closes the Logic for good. It cleans up the plugins
and the listeners, aborts the signal, and stops state changes, and a later
`initialize()` cannot start it again. So `onInitialize` catches a failure that
the instance can survive where it occurs, reports it, and leaves the instance
usable. It rejects only when the instance cannot work.

When cleanup starts, the Logic's `signal` aborts, and `setState()` does
nothing until a restart gives a new `signal`. Keep the signal in a constant
before an `await`, and pass it to async work so teardown cancels it. Add no
"closed" flags to Logic classes. Combine signals with `combineSignals()`, never
`AbortSignal.any`, which iOS 16.4 does not have.

**Rule W.** User writes finish even after unmount. The signal stops reads,
refreshes, and display-only work. Saves, deletes, uploads, imports, queued
mutations, sign-out, and steps to finish are exempt. Never pass the signal to a
write or stop it on a signal check. If `architecture/logic-signal` warns about
a write, name Rule W in the disable comment. Memex runs this rule as a
warning. Write queues drain after cleanup. State changes
after cleanup are ignored. Check the signal after a write only before local UI
work. `LatestRequest` is for reads, not writes.

## Effect for async work

Use Effect for each new async operation that the application owns. When a
change alters what an existing Promise operation does, change that operation
to Effect in the same change. Do not copy nearby Promise code. It is old.

A change to a request, to result handling, to what it stores, to an error
path, to a retry policy or to cancellation alters the operation. A comment,
a layout or type-only edit, a mechanical rename, an unrelated synchronous change
or an edit to another method does not. Change only the affected operation, and
wrap its Promise dependencies lazily where it calls them. When the change needs
a separate risky change, name the blocker and link a follow-up issue in the
pull request. This exception is for old work only.

The rule applies to Logic, plugins, Services, Storage, handlers and background
work. Synchronous code, such as a derived value, does not use Effect.
[Effect operations](effect.md) shows how, and what `pnpm run check:effect`
checks.

## Dependency flow

Keep dependencies moving in one direction:

### Main application dependency paths:

- Background Logic classes -> Service class -> external services or APIs
- Background Logic classes -> Storage class -> persistent data
- Backend Logic classes -> Service class -> external services or APIs
- Backend Logic classes -> Storage class -> persistent data
- Backend function handlers -> Backend Logic classes
- UI components -> UI Logic classes -> Services -> external services or APIs
- UI components -> UI Logic classes -> Background remote interfaces -> Background Logic classes
- Logic classes -> LogicPlugin classes
- LogicPlugin classes -> the same dependencies permitted for their consuming Logic layer
- Logic, LogicPlugin, Service, and Storage classes -> pure same-feature or global utility functions

The typed event and transport rules below define additional paths. UI Logic
uses a Background remote interface for all persistence, also for persistence
that only the UI uses. UI Logic, a LogicPlugin that UI Logic uses, and UI
components do not call Storage directly.

Avoid cross-feature imports. A feature's public surface (types and interfaces, including remote and event interfaces) is its `types.ts`
files; every other file is private to the feature.

Two exceptions apply:

- `core` holds code for other features to use. Any feature may
  import from `core`, including runtime code.
- Composition roots may import from any feature, because they construct every
  feature's classes.

Logic classes should not call or depend on other Logic classes directly. The
exceptions are Logic dependencies on LogicPlugins, dependencies on typed
remote or event interfaces, and the reader of a global plugin. A local UI Logic gets the
reader in `deps` and imports only its type, from the feature's `types.ts`.

Use events when one Logic class must react to state or behavior owned by another
part of the application. Events may be notifications or request/response. A Logic
class may subscribe to another feature's public typed event interface. Supply event
interfaces through Logic setup functions or a composition root. If coordination
spans several features, create a coordinating feature that composes their public
event interfaces.

UI Logic is created by the component that owns it, not by a composition root, so
that component supplies event interfaces through `deps`:

- App-wide events come from a channel the composition root creates and exposes
  on the frontend App as a listen-only interface.
- Events from a global plugin come from its reader, such as
  `useGlobalReader("auth").events`. The event types are in the `types.ts` of
  the feature that sends them.
- Events from another component-owned Logic come from that Logic's `events`. The
  component reads the Logic from the provider that owns it and passes its
  `events` typed as a listen-only interface.

Subscribe in `onInitialize()`, so cleanup removes the listener. Use `listen()`
for an event interface, and `registerCleanup()` for another kind of
subscription, such as one that a Service returns.

Service classes should not depend on other Service, Storage, or Logic classes. If
several external capabilities form one integration boundary, one Service class may
encapsulate them. Otherwise, coordinate them in Logic.

Storage classes should not depend on other Storage, Service, or Logic classes.

[Core Services](#core-services) are the one exception to both rules.

## Where code belongs

[Class roles](#class-roles) says what each class holds. When in doubt, ask
which layer owns the decision:

- External boundary details belong in Service or Storage classes.
- State transitions and product behavior belong in Logic or LogicPlugin classes.
- Rendering and presentational logic belongs in UI components.
- A UI component keeps no state of its own. It does not call `useState` or
  another hook that `stack/no-component-state` lists in the lint
  configuration. Even an open list or a hover goes in a Logic, made with
  `useLogic`. The one exception is `KeepAliveOutlet`, which holds rendered
  routes. The rule also stops default, namespace, dynamic, and `require`
  imports of `react` in frontend code, because a check of hook names cannot
  see `React.useState`. Test files have no such limit.

Classify a boundary by what it does:

- Third-party HTTP and WebSocket clients, authentication SDKs, and browser or platform capabilities belong in Services. Examples: `chrome.tabs`, Memex Auth, Realtime subscriptions, and the invocation of a cloud function.
- A `CloudFunctionService` only wraps the invocation of a cloud function. It does not replace the architecture inside the function's handler.
- A Service may transport data or change notifications, such as a Realtime Service that carries database changes, but direct database reads and writes belong in Storage.
- Filesystem access belongs in a Service when it exposes a platform capability. It belongs in Storage when it persists or loads application data.
- The web extension messaging transport implements the Background remote interfaces, and it may stay in transport or composition infrastructure. Feature code that uses raw platform messaging as a capability uses a Service.

## Application setup

Use composition roots to construct Storage and Service instances, then inject
the required dependencies and explicit initial state into Logic instances.
Expose typed `storage` and `services` collections on the application. Backend
applications also expose their long-lived `logic` collection.
Keep dependency setup here and business rules in Logic classes.

Read environment configuration once, in the live composition root, with
parsers that return typed values. Pass plain config values into Service,
Storage, and Logic constructors. These parsers are a deliberate exception to
wrapping platform capabilities in Services: the root needs the config before
it can construct Services, and the environment is read once with no I/O worth
faking. Tests pass config values directly and never read the environment.
Feature modules may export schemas for their own settings, but must not read
the environment themselves.

Backend Logic constructors accept a shared props type that selects the required
Storage and Service instances by their keys. Feature
props types can extend it with additional dependencies. Pass the props to the
base Logic as `deps` and read them through `this.deps`; do not store them in a
second field. Operation method parameters contain operation data; they do not
supply Storage or Service instances.

Backend Logic instances are shared by every request for the life of the server.
They must not hold per-request or per-user state, such as the current user,
request data, or the progress of one caller's operation. Pass that data as
method parameters; handlers pass the verified caller identity the same way. Backend Logic state is only for process-wide state, such as a simple cache.

Use separate live and test roots with the same application interface. Tests must
not load live integration modules. A Service needs a fake only when tests
cannot use the real implementation.

A Storage class needs only one implementation, because a root injects the
client or handle that it reads and writes through. A backend Storage class
receives the database client. A frontend Storage class receives the browser's
storage as a handle, and does not name a browser global such as `localStorage`.

For a frontend, create the Storage and Services once per application instance.
[UI Logic in React](ui-logic.md) has the rules for UI Logic in a component.

Two error boundaries keep a rendering error, which is a defect, from blanking
the page. [UI Logic in React](ui-logic.md#error-boundaries) has the rules.

Keep one `LatestRequest` per independent read. Use the signal from `start()`
to cancel the previous request on refresh, polling or a query change. Call
`cancel()` when the result becomes obsolete. `SearchLogic.handleSelectSummary`
replaces a pending read on each selection. `ThreadHistoryLogic.loadPage`
keeps separate requests and paging state for `currentPage` and `allChats`.

## Backend function handlers

Backend function handlers are transport entrypoints. New handlers should validate and
normalize their input, apply transport-level authentication when required,
delegate to a backend Logic entrypoint, and map the result to the transport
response. Business logic belongs in backend Logic classes, while external calls
and persistence remain in Service and Storage classes.

A handler takes no Storage, and no Service except a Core Service. Keep
handlers in the feature that owns the operation.

Business logic that already exists inside a handler breaks this rule, and a
review reports it as legacy debt. A normal coding task does not have to
refactor that structure only to correct it. Put new business logic, and
business logic that a change rewrites, behind a backend Logic class.

## Access decisions

A failed dependency is never an access decision. A gate or an access check
refuses access only when the data that decides access gives that answer. When
it cannot read that data, because a query failed, a provider did not answer,
or a usage limit stopped the read, it fails with an error that says the
service is unavailable. It does not catch the failure and return `null`,
`false`, or an empty list.

A client follows the same rule. It ends access only on an answer from the
backend that says so, and never on a status alone, because a proxy can answer
with any status. After any other failure the user stays signed in, an open
page and an open socket stay open, and data on the device stays.

## Logging

Write diagnostic output through the logger Core Service. Do not call `console`,
except in the console logger and in command-line scripts, whose output is for
the person who runs them. Memex's lint still permits `console.warn` and
`console.error`.

- Keep the message constant and put the details in fields:
  `logger.warn("Readiness check failed", { error })`. Entries with one message
  can then be found and counted.
- Pass an `Error` as a field value. Each implementation keeps its stack.
- Do not log passwords, session tokens, secrets, or request bodies.

Use `error` for a defect or a failure that needs a person, `warn` for a problem
the application handled, `info` for normal events such as one handled request,
and `debug` for detail that helps only during development.
