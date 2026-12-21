// The note document is rendered by the editor, so only descendant selectors reach it.
export const READ_ONLY_DOCUMENT_CLASS_NAME =
    '[&_.memex-editor-wrapper,&_.memex-editor-wrapper_.ProseMirror]:min-h-0 [&_.memex-editor-wrapper_.ProseMirror]:px-0 [&_.memex-editor-wrapper_.ProseMirror]:py-0 [&_.memex-editor-wrapper_.ProseMirror_blockquote]:p-3'
// The same top inset as the read-only card's padding; highlights nested in the note keep theirs.
export const EDITABLE_DOCUMENT_CLASS_NAME =
    '[&_.memex-editor-wrapper_.ProseMirror:not(.ProseMirror-focused)_.ProseMirror-trailingBreak]:inline [&_.ProseMirror:not(.ProseMirror_.ProseMirror)]:pt-3'
export const FOLDED_TEXT_CLAMP_CLASS_NAME =
    '[&_.memex-editor-wrapper_.ProseMirror]:line-clamp-4 [&_.memex-editor-wrapper_.ProseMirror]:mask-b-from-60%'
export const FOLDED_SELECTOR_CLAMP_CLASS_NAME =
    '[&_.memex-reference-pill__text-selection_.memex-editor-wrapper_.ProseMirror]:line-clamp-4 [&_.memex-reference-pill__text-selection_.memex-editor-wrapper_.ProseMirror]:mask-b-from-60%'
