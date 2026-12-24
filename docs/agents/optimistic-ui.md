# Optimistic UI

Use `executeTask` to track work and prevent duplicate submissions. Change state
in the task before requests or background work. Keep the optimistic value until
a response requires correction. Use [keyed saves](keyed-saves.md) for individual
items. Apply server IDs, revisions and normalized values from
[write responses](ui-server-data.md#writes-return-their-changes) without
refetching.

Correct only failed changes. Preserve concurrent edits, completed work and retry
input. Explain failures and recovery locally. Handle rejections. Correct refused
changes before retrying. Persist pending work through Storage if necessary.

Hold requests in tests. Check state and database rows before, during and after
success and failure.

## Task state

`executeTask` requires `<name>State: TaskState` and
`<name>Error: string | null`. TypeScript checks both fields. The task sets
`running` immediately. Disable controls during `running`. Duplicate calls do
nothing. The Promise resolves even on failure. Read `success` or `error` from
state. Superseded tasks returning normally succeed. The cancelling action owns
final state.

For forms add `<name>FieldErrors: TaskFieldErrors | null`. Show field messages
by path. Show the general error only without field messages.

## Example

Save the row and its position, then remove it immediately. Send the delete
request in a keyed save with the row ID. Restore only that row on failure and
report there. If the server reports a missing record, keep it removed and show
the error above the list. If deletion succeeds but cleanup fails, keep the row
removed and report the cleanup error.

Each action decides what it can correct. Use this pattern without changes to
base Logic or `useLogic`.

After correction [capture](error-tracking.md) network and 5xx failures. Keep
expected 4xx errors local. For manual reporting, disable automatic capture with
`{ init: { capture: false } }` and reuse the key for resolution. Other requests
retain automatic reporting. Import `isReportableApiFailure` from
`features/api/client/api-client`. It excludes 4xx and cancellations. Return the
Effect from the task factory after the optimistic change. Wrap the submitted
write and its resolution in `Effect.uninterruptible`, and keep the page signal
out of the request. `Effect.tapError` preserves task errors.

```ts
const signal = this.signal;
return Effect.tapError(
  // A submitted write finishes after page close so the server and local error
  // state stay in sync. Omit the page signal from the request.
  Effect.uninterruptible(
    Effect.gen({ self: this }, function* () {
      yield* Effect.tryPromise({
        try: async () => {
          const response = await this.deps.api.notes[":noteId"].$put(
            { param: { noteId: encodeApiParam(noteId) }, json: changes },
            { init: { capture: false } },
          );
          await requireApiSuccess(response);
        },
        catch: (error) => error,
      });
      yield* Effect.tryPromise({
        try: () => this.deps.services.errorCapture.resolve("notes:save"),
        catch: (error) => error,
      });
    }),
  ),
  (failure) => {
    // Restore only the state that this save changed.
    restoreChangedState();
    return !signal.aborted && isReportableApiFailure(failure)
      ? Effect.tryPromise({
          try: () =>
            this.deps.services.errorCapture.capture({
              level: "error",
              key: "notes:save",
              title: "The note could not be saved",
              message:
                failure instanceof Error ? failure.message : String(failure),
              source: "frontend",
            }),
          catch: (error) => error,
        })
      : Effect.void;
  },
);
```
