# Sidebar Agent Instructions

The sidebar must stay a shell around in-page actions and Dashboard routing. Do not add sidebar-specific implementations that know how Dashboard editors, AI chat drafts, notes editors, or Dashboard internals execute commands.

For outside actions that ask Dashboard to do work, including route changes, add-reference/add-mention requests, AI chat instant summaries, and editor command execution, emit Dashboard-level events that are normalized by `client/src/features/dashboard/utils/event-router.ts`.

Do not call editor-specific APIs from sidebar code for Dashboard actions. This includes `enqueuePendingEditorCommand`, `newAIChatThread`, `sendAIChatMessage`, AI chat editor IDs, direct editor refs, or custom "if Dashboard is not ready then do X" branches. Queue the Dashboard event through the existing sidebar Dashboard readiness flow and let Dashboard/event-router/editor command handling own execution.
