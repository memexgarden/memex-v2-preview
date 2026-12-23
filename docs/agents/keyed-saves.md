# Saves of the items of a list

## When to use which

Use `executeTask` when duplicate calls should do nothing, including forms,
dialogs, undo, loads and whole-page actions. Use `KeyedSavesPlugin` for
individual rows or cards. One `executeTask` name for all rows would drop a
second deletion while the first runs. For bulk changes run `savePage` inside
`executeTask` to retain errors.

## How it works

Register `saves: ({ services }) => new KeyedSavesPlugin({ services })` from
`client/src/features/core/logic/keyed-saves-plugin.ts`. Supply a
[lazy factory](effect.md#ui-logic), e.g.
`this.plugins.saves.save(itemId, () => this.removeEffect(itemId))`.

- Use one ID for every action on an item. Different keys run concurrently. Each
  key starts immediately when free, so the optimistic change shows in the same
  frame as the click. It processes calls in order. Separate keys for editing and
  approving the same row could approve the old values.
- `save` never rejects. Failure resolves the failed call and its skipped
  same-key queue to `false`.
- `savePage` waits for earlier page saves and running or queued item saves.
  Later items wait for it. If an awaited item fails, page work skips and rejects
  to avoid applying stale values.
- Omit the Logic signal. Running and queued saves continue after cleanup.
  Results received while closed appear on restart. Closing the browser loses
  the in-memory queue.
- An interrupted item resolves to `false` and restores its previous messages.
  An interrupted page save rejects so `executeTask` can restore its fields.

## State

Read `useLogicState(logic.plugins.saves)` without extra task fields.
`pendingByKey` counts running and queued saves. Idle keys have no entry. Show
loading while an entry exists. `errorsByKey` holds the latest failure for each
key until the next save of that key. `fieldErrorsByKey` holds backend field
errors. Show errors at the item or above the list if gone.

## Errors and optimistic changes

Apply [optimistic changes](optimistic-ui.md) when work starts, including after
queueing. Correct only the failed item. Use `Effect.tapError` for
[reporting](error-tracking.md) so the plugin retains failures.
Pass the logger in `services` to report defects. The plugin shows a generic
message and keeps defect details out of field errors. A page save rejects
with the original expected error or a safe error with the defect as its
`cause`. The enclosing task skips reports that the plugin already made.

## Tests

`keyed-saves-plugin.unit.test.ts` covers ordering, skips, bulk saves and
restart. Test feature outcomes in Logic, including overlapping deletions.
