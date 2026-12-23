# Effect operations

Follow the [conversion rules](code-architecture.md#effect-for-async-work). See
Notes and the core Logic tests `execute-task-effect.unit.test.ts` and
`cached-load-compat.unit.test.ts`.

## Operations

Return lazy `Effect.Effect<A, E>` values. Compose steps with `Effect.gen` and
`yield*`. Type expected errors. Preserve defect reports and interruption.

```ts
private saveEffect(content: NoteContent): Effect.Effect<void, unknown> {
  return Effect.gen({ self: this }, function* () {
    yield* this.deps.notes.saveNoteEffect(this.deps.noteId, content);
    this.setState({ isDone: true });
  });
}
```

Wrap each Promise at its call site so Effect can interrupt between steps. Use
`Effect.tryPromise` for requests and SDK calls. Combine its signal with timeouts
and pass it to the transport. Discard late results if an SDK cannot cancel a
call. Use `Effect.promise` when failure indicates a defect, as in Storage.

## UI Logic

Keep actions awaitable. Pass lazy factories to task and save runners, e.g.
`this.executeTask("save", () => this.saveEffect(content))` or
`this.plugins.saves.save(id, () => this.removeEffect(id))`. The runner executes
the Effect and retains failures.
[Report them with tapError](optimistic-ui.md#example).

New or changed `CachedLoad` instances use `runEffect` and Effect-returning
`fetch`. Keep `run` for unchanged callers. Restartable owners supply a signal
getter.

```ts
private readonly notesLoad = new CachedLoad<void, Note[]>({
  signal: () => this.signal,
  runEffect: (work) => this.executeTask("loadNotes", work),
  fetch: () => this.fetchNotes(),
  store: (_key, notes) => this.setState({ notes }),
});
```

### Interruption and submitted writes

`executeTask` runs Effects with the Logic signal. An interruption alone
restores the previous task fields without an error report. After cleanup,
the fields return on restart. A Promise callback must check its own signal.
Returning normally counts as success.

`LatestRequest.start()` cancels the previous request. `CachedLoad` shares a
pending read per key. Reset discards the read. A merged write cancels the
current attempt and starts a fresh one. Both helpers forward owner
cancellation without requiring `AbortSignal.any`.

For a submitted write that must finish after cleanup, protect the write and
its required cache changes with `Effect.uninterruptible`. Keep the page
signal out of that request. Check the original signal before any later
page action. [Keyed saves](keyed-saves.md) already run independently of the
page signal, including saves still in the queue.

## Backend

Backend Logic, Services and Storage return Effects. Use
[`runHandlerEffect(work, context.req.raw)`](code-architecture.md#backend-handlers)
to interrupt reads on disconnect. Wrap
[whole transactions](database.md#transactions) and keep their callbacks
Promise-based. Interrupting a wait may leave driver work running.

## Boundaries

Run once in a task, keyed save, handler runner, script or test.
`stack/no-effect-runner` prohibits direct runs in HTTP handlers and backend
Logic. Preserve Promise contracts at public boundaries that need them, including
framework callbacks, listeners, SDKs and streams.

## The check

`pnpm run check:effect` compares staged, unstaged and new files with the default
branch merge base or `--base <ref>`. CI requires the pull request base. Projects
skip template-owned files.

It scans TypeScript in `<workspace>/src/` and repository-relative
`effectSourceRoots` in `lint.project.json`, excluding tests and declarations.
Missing configured directories fail both lint and the check.

It rejects new or changed inline async factories in `this.executeTask`,
`plugins`-owned `KeyedSavesPlugin.save` or `savePage`, and `CachedLoad` with
`run`. Review covers indirect cases such as Promise helpers.

Unchanged code, moves, comments, layout and type edits pass. For necessary
exceptions, including mechanical renames inside old async factories, put the
reason and follow-up issue above the call.

```ts
// oxlint-disable-next-line stack/effect-factory -- The SDK returns only a Promise. Follow-up: #123.
```
