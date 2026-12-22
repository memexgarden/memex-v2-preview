# Memex Editor Spec

Purpose

- Provide a rich-text editor with Memex-specific references, mentions, tags, and images.
- Keep stateful, testable logic in `logic.ts` and keep `index.tsx` mostly presentational.
- Keep this spec up to date as the editor implementation changes.

File Map

- `index.tsx`: React component + TipTap setup + DOM event wiring.
- `logic.ts`: MemexEditorLogic (state, lifecycle, public methods). It delegates to `utils/`: `editor-keydown.ts`, `editor-paste.ts`, `editor-drop.ts` and `editor-options.ts` (key, paste and drop handling, editor options); `editor-content-edits.ts`, `insert-editor-reference.ts` and `add-editor-mention.ts` (insertions); `editor-image-upload.ts` (image inserts and uploads); `editor-document-content.ts`, `editor-runtime-content.ts` and `editor-input-sync.ts` (document content, HTML serialization and input sync); `editor-bootstrap.ts` and `editor-commands.ts` (queued commands); `editor-actions.ts` and `editor-ref.ts` (actions and the ref).
- `ui/nodes.tsx`: TipTap nodes and React NodeViews for references and pills. The root `nodes.tsx` re-exports this module.
- `reference-utils.ts`: reference runtime building. Storage/runtime conversions and normalization live in `utils/storage-content-conversion.ts`, `utils/reference-storage.ts` and `utils/content-reference.ts`.
- `contexts.ts`: React contexts shared across node views and nested editors.
- `utils/extensions/*`: Stream animations + search highlight behavior.

Core Concepts

- Storage vs runtime:
  - Storage content uses `memex-reference` nodes (normalized via `normalizeDocForStorage`).
  - Runtime content uses `memex-inline-reference` and `memex-block-reference`.
  - `convertStorageContentToRuntime` bridges storage to runtime on load.
- Reference attrs are stored on the node; in runtime they are split by node type and
  rendered via NodeViews in `nodes.tsx`.

Editor Lifecycle

- `index.tsx` creates a TipTap editor via `useEditor`.
- On create: logic receives `setEditor`, and `onEditorReady` fires.
- On destroy: logic clears the editor reference.
- Content updates:
  - `content` prop is converted to runtime and used for initial render.
  - Logic updates `initialContent` when it has runtime content. It replaces
    different content in a live read-only editor after the initial command
    finishes. It does so only when no bootstrap task is running, streaming
    is off, and the editor is inactive.

Logic State (MemexEditorLogic)

- `isEditorReady`: true after `setEditor`.
- `initialContent`: the canonical reset target used by cancel.
- `mentionState` / `tagPickerState`: current popup query + position.
- Internal selection tracking stores the last valid text selection so insertions can
  survive mobile blur/focus loss from overlay pickers.
- Internal flags track popup navigation to filter key handling.

Key Event Routing (Centralized)

- `keydown` events are intercepted in `index.tsx` and passed to logic.
- If mention/tag picker is active:
  - Arrow keys / Enter / Escape are forwarded to the respective popup via events.
  - Escape emits a close event.
- If no popup is active:
  - Cmd/Ctrl+Enter confirms edit.
  - Escape calls the host's `onCancel` callback. The imperative `cancelEdit`
    method resets the editor to `initialContent` when it is available.

Reference Insertion

- `insertReferenceContent` uses storage attributes, the editor role, and the
  editor context to choose the node type.
  - Chat inserts inline references. Notes also use inline nodes for single
    YouTube timestamps and certain references to content other than the
    current note source: pages, views, chat threads, and chat messages.
  - For the other cases, `buildReferenceRuntime` selects the node type.
    Images and YouTube screenshots use block nodes. Drawings and tags use
    inline nodes. The editor role determines the type for other references.
- Optional `rangeToDelete` (used by mention/tag suggestion selection).
- Logic tries the preferred range, the captured current selection, and the
  last known selection in that order. It uses the end of the document if none
  of those ranges are valid.
- With `insertWithNewParagraph`, logic inserts a paragraph immediately after
  the block reference if it finds the inserted node and an empty paragraph
  does not already follow it.
- `insertMentionFromEntity` and `insertTagReference` are thin helpers around
  `insertReferenceContent`.

Mention & Tag Picker Flow

- TipTap `Suggestion` extension emits `mentionStart/tagPickerStart` with query + position.
- Logic listens for events matching `editorId` and updates popup state.
- `index.tsx` renders popups based on logic state.
- On selection:
  - The suggestion plugin key provides the replacement range.
  - Logic inserts the reference, removing the trigger text range.

Image Handling

- Paste/Drop intercepts images:
  - From clipboard files.
  - From non-empty dropped image files. Logic can use an extracted image URL
    as metadata. A drop with only a recognized image URL inserts no image.
- Logic inserts a local object URL reference node immediately, then uploads the file.
- On upload success, node attrs are updated to a public URL.
- On upload failure, node attrs are updated with `comment: "Upload failed"`.

Serialization

- `getEditorJSONState` returns normalized storage content.
- `getEditorHtmlState` converts storage -> runtime then uses `generateHTML`.

Imperative API (MemexEditorRef)

- Exposes focus, add mention, append content, clear, confirm, cancel, blur,
  get JSON/HTML, insert image from base64, cursor-aware structured insertion,
  and animation control.

Extensions (Runtime)

- Base: `StarterKit`.
- Images: `MemexImage` with `contentId` attrs.
- Placeholder.
- Suggestions for `@` (mentions) and `#` (tags).
- Reference nodes: `InlineMention`, `BlockMention` from `nodes.tsx`.
- Streaming animations: `StreamAnimationExtension` (assistant mode).
- Search highlights: `SearchHighlightExtension`.

Contexts

- `MemexEditorContext` provides editor context and a nested editor renderer.
- `ExternalReferenceCountersContext` supplies counts for NodeViews.
- `DepthContext` tracks nesting depth of inline editors.

Invariants

- Logic only reacts to popup events whose `editorInstanceId` matches `editorId`.
- Cancel resets to `initialContent` if available.
- Use relative imports within this feature. The root `nodes.tsx` re-exports
  `ui/nodes.tsx`, and `index.tsx` re-exports the reference chip components.

Known Gaps (Test/Behavior)

- Image upload success/error paths are async and not covered by current logic tests.
- Real NodeView rendering depends on React contexts and is not exercised in unit tests.
