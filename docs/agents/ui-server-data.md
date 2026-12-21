# Server data in UI Logic

Read [global UI state](ui-logic.md#global-ui-state) first.

## Server data in global plugins

Load on demand. Plugin `onInitialize()` subscribes without fetching. Page Logic
calls reader methods such as `holdNotes()` and `ensureNotes()` in
`onInitialize()`. Pass the release function to `registerCleanup()`.

Keep loading state and errors per key. Show a spinner only during an uncached
load. Reserve `null` for unloaded data. Show empty text for `[]`. Each kept page
shows only its own key state. Render cached data immediately. On refresh failure
keep it and show an alert with retry above it.

Use one `CachedLoad` from `features/core/logic/cached-load.ts` per data kind.

- `hold(key)` returns a release function. Loaded, held keys remain fresh through
  write changes, including on hidden routes. `ensure(key)` skips fresh keys.
  Unheld keys become stale and reload in the background on next use.
- Use `limit` to bound loaded keys. After a load, evict the least recently used
  unheld key when needed. Remove its state through `evict`. Keep all cached
  server data in memory because it can contain private data. Never put it in
  browser storage.
- Editing forms use `refresh(key)` even on fresh data to avoid overwriting other
  devices' changes. Remove missing records and call `forget()`.
- `writeMerged()` forces overlapping loads to fetch again before storing.
  `reset()` clears loads and stops pending fetches.

Use `keepUnchanged`, `mergeById` or `removeIds` from
`features/core/logic/keep-unchanged.ts` for every write. Preserve unchanged
nested identities and match list entries by ID even after reordering. Tracked
state uses identity, so components that read unchanged entities skip a render.

## The shape of a cache

Store each kind in one `<entities>ById` map. Keep IDs and key-specific values
per loaded key, e.g. `{ patient, itemIds, historyLineIds }`. Lists read IDs
only. Pass each row its ID so `useGlobalPlugin` subscribes to that entity alone.
Reading whole maps causes unnecessary renders and violates
`architecture/cache-map-reads`.

## Writes return their changes

Never refetch after writes. `core/tests/api-change-routes.test.ts` checks the
classification of each write. It rejects unclassified writes and routes that
combine the no-cache list with either marker.

- For cached changes use `returnsChanges` and
  `respondWithChanges(context, result, changes)` from
  `core/handlers/change-envelope.ts`. A success missing `changes` returns 500.
- For uncached operations record the reason in `noCacheRoutes` in
  `lint.project.json` or template `lint/api-route-lists.json`. Never combine
  this exception with either marker.
- For service-only endpoints use `externalCaller` from
  `core/handlers/external-caller.ts`. It preserves paths and rejects requests
  with `Origin` with 403. No envelope is required.

Register entity kinds in `ApiChanges` in `core/server/api-changes.ts`. Return
`{ result, changes }`. Normally use `EntityChanges<Entity>` with complete
`upsert` entities and `remove` IDs. Reuse read-route code. Compute derived
fields only on the server.

Before callers read responses, the client publishes changes and request start
time on App's listen-only `apiChangeEvents`. Plugins listen in `onInitialize()`
and merge their own kinds and ignore requests started before reset. Use the same
channel and envelope for server push. Test merged state for each envelope route
through plugin integration tests.

`architecture/api-writes` restricts POST, PUT, PATCH and DELETE calls to
`*-global-plugin.ts` except listed uncached routes. `architecture/api-reads`
restricts GET likewise except `localLoads`. `architecture/removed-names` bans
`invalidate()`, `apiWriteEvents` and project `removedNames`.

## Where server data lives

Keep screen server data in a global plugin of the feature. Follow
[the model feature](README.md#the-model-feature). Inject global readers through
`deps`. Local Logic owns drafts, fields, selections, open flags and write tasks
per instance. Render supplies inputs. Eviction discards state and unmount
cancels work via `signal`. A screen creates its Logic before it requests data.

Allow local loads only for brief tasks, oversized data or rapidly changing
streams. Explain in a comment and list the file and reason under `localLoads` in
`lint.project.json`.
