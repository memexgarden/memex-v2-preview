# UI performance checklist

Reuse existing project helpers and ask before dependencies. In build mode
apply the rules while you write, then check the diff against the list. Audits
measure, check and report. They change code only on request.
Prioritize useful first content and limit subsequent updates to changed data.

## Checklist

### 1. What loads before the first paint

- Start data, platform and initial code in parallel from a small entry.
  Verify a small acyclic boot graph in build output. Check for import chains,
  editors, heavy renderers, validators, parsers, charts, animation libraries,
  SDKs and realtime clients. Use static rich text until editing.
- Split routes, overlays, dialogs, drawers, tabs and imports into chunks.
  Load only applicable device and runtime variants.

### 2. How lazy parts load

- Avoid `React.lazy` with Suspense on initial or tap-opened screens.
  Reveal can take about 300 ms even from cache. Share one promise with
  synchronous `getLoaded()`, `.preload()` and reset on failure.
- Use an error boundary or error state with retry that reports to the error
  system. Report one failed shared load once.

### 3. Preloading

- Start initial code with data, using HTML modulepreload where possible.
  Preload likely code and cheap data on hover, focus, hotkey or parent open.
- After a painted frame download remaining chunks from the build manifest
  in parallel at `fetchPriority=low`. Evaluate one per idle slot. Pause during
  critical streaming and briefly after scrolling. Cancel on unmount.

### 4. Startup ordering

- Start one critical request via inline script or service worker before app
  download completes. Reuse it. Load unopened screens' data on demand.
- Render stored sessions immediately. Delay confirmation, secondary lists,
  tags, counts, pings, SDKs, focus and shortcuts until content paints.
  Avoid full-page spinners.
- Read local data synchronously. Commit the correct theme and persistent
  skeleton on frame one. Serve repeat shell and hashed assets cache-first.

### 5. Render isolation

- Subscribe by field and item, including tags, counts, selection and readiness.
  Keep state in the smallest owner. Preserve unchanged object identity through
  deep merges and list IDs. Identical refreshes must cause zero renders.
- Require React Compiler. Check hot component coverage in CI for silent skips.
  Avoid `useMemo`, `useCallback`, `memo`, `ref={obj.member}` and unstable
  dependencies or identity comparisons.
- Reserve effects for external synchronization. Check abort signals in async
  continuations. Defer large result mounts with `useDeferredValue` or transitions.
  Mount tooltips, menus and hover controls on first interaction.
- Virtualize long lists against the actual scroll container.

### 6. Layout and measurement

- Avoid layout reads during render and after same-task writes, including
  `getBoundingClientRect`, `getComputedStyle`, `offsetHeight`, `scrollTop`
  and `clientHeight`. Share a `ResizeObserver` and read `borderBoxSize`
  to exclude transforms.
- Compute virtual heights from data by item type. Measure only estimates
  once, never through offscreen mounts. Reserve space for late content.

### 7. Media

Use thumbnails in lists and cards, through the project's image cache or
proxy when it has one. Reserve originals for
fullscreen. Below initial rows set `decoding="async" loading="lazy"` and
dimensions or aspect ratio.

### 8. CSS and fonts

Ship minimal base CSS and per-chunk utilities with literal classes. Use
few static `@font-face` files. Preload initial fonts only. Animate placeholder
opacity or transforms only and pause offscreen.

### 9. Data shape for the client

List responses carry only the rendered fields. Fetch full records on open
or copy. Stream rows before their details, then update details per row. Page or search large secondary collections on demand. Compress gateway
JSON with zstd, gzip or Brotli.

## Measuring

Measure before and after. Use the lowest sufficient evidence level. Levels 1
(code) and 2 (build output) confirm findings but rank them only by estimate.
Rank leading findings with level 3 (lab) or 4 (production) measurements. Use representative data for costs that scale.

### Level 2: build output

One production build suffices. Label development numbers if production is
unavailable. Save the chunk graph, cycles, variants, CSS, fonts and preload
manifest. List files and gzip bytes required before the first frame.

### Level 3: lab runs

Serve the production build locally. Use a clean foreground browser without
extensions and no competing processes. State CPU and network conditions,
such as 4x slowdown and Fast 4G. Run at least five times each with cold
(cache and service worker cleared) and warm visits. Report median and spread.

- Record navigation, critical request start, response and first content paint.
  Trace response to paint in Chrome or a CPU profile. Identify unrelated work.
  Justify each request before paint.
- Wrap `__REACT_DEVTOOLS_GLOBAL_HOOK__.onCommitFiberRoot`. Compare changed
  fibers and `actualDuration` per interaction within one load during activity
  or cache writes. Buffer `long-animation-frame` and `longtask` entries.

### Level 4: production data

Prefer telemetry with p50, p75, p95 and device or network mix for content
times, request latency and payloads. Otherwise probe repeatedly from a fixed
location. Avoid unstable connections. Model heavy realistic users in labs.
Get approval before reading real user data. Never modify it.

Show timing rounds as columns, newest first. Include level and conditions
in headers.

## Audit procedure

One owner handles all builds and level 3 and 4 measurements sequentially.
Use the coordinator or a dedicated benchmark agent for large trace sets.
Stop other work during measurement.

1. State the requested scope or default to the main route. Identify framework,
   bundler, state, cache, entry, lists and helpers. Save one build's stats.
2. Save baseline critical bytes, waterfall, first-content timeline and
   render counts for one or two common interactions. Share traces and numbers.
3. In build mode and for small diffs or single components, check the list
   yourself. Otherwise start reviewers together in one message, one per
   group, splitting large groups by area up to ten total.
   - Groups: chunk graph (1); lazy loading and preload (2, 3); startup (4);
     subscriptions, state owners and cache identity (5); compiler, effects,
     deferred mounts and overlays (5); virtualization and layout (5, 6);
     assets (7, 8); data shape (9), only when the backend is in reach.
   - Supply scope, project notes, stats path, exact checklist items, relevant
     baseline, report format and searches: `React.lazy`, `Suspense`,
     `useMemo`, `useCallback`, `memo(`, `getBoundingClientRect`,
     `getComputedStyle`, `offsetHeight`, `new ResizeObserver`, `useEffect`
     with fetches, heavy top-level imports in entry or route files, `<img`
     without `loading` or `decoding` and first-screen mount requests.
   - Reviewers may read code, saved measurements and dashboards. No builds, browsers, profiles or production requests. Give each
     finding's confirming and ranking levels, impact or labeled estimate.
     Request missing measurements by finding, level, route, interaction,
     data size and metric.
4. Remove duplicates and recheck each source line. After review combine
   requests per scenario. Measure top estimates sequentially in paint or
   interaction milliseconds, gzip bytes, pre-paint requests or renders.
5. Separate confirmed findings from suspicions. Rank paint before interaction,
   then by impact. Prefer measurements at similar magnitude. List passes too.

| Rank | Rule | File and line | Impact or labeled estimate | Level and conditions | Fix |
| ---- | ---- | ------------- | -------------------------- | -------------------- | --- |

When asked to fix, change one finding at a time and repeat measurements.
