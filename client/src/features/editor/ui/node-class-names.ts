export const referencePrimaryActionStyles =
    'relative [&>:not([data-reference-primary-action],[data-reference-floating-action])]:relative [&>:not([data-reference-primary-action])]:pointer-events-none [&>:not([data-reference-primary-action])_:is(button,input,textarea,select,a,iframe,[contenteditable=true])]:pointer-events-auto [&>:is(button,input,textarea,select,a,iframe):not([data-reference-primary-action])]:pointer-events-auto [&>[data-reference-primary-action]]:absolute [&>[data-reference-primary-action]]:inset-0 [&>[data-reference-primary-action]]:size-full [&>[data-reference-primary-action]]:min-h-0 [&>[data-reference-primary-action]]:z-0'
export const timestampBadgeStyles =
    'bg-muted px-2 py-1 text-sm text-foreground whitespace-nowrap inline-flex items-center min-h-5 box-border'
export const pill =
    'memex-reference-pill group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 bg-muted focus-visible:ring-2 focus-visible:ring-ring'
// The quote is a nested editor document, so only descendant selectors reach it.
export const NESTED_QUOTE_DOCUMENT_CLASS_NAME =
    '[&_.memex-editor-wrapper]:min-h-0 [&_.ProseMirror]:p-0 [&_.memex-editor-wrapper_.ProseMirror]:px-0 [&_.memex-editor-wrapper_.ProseMirror]:py-0 [&_.ProseMirror]:min-h-0'
export const flexCenter = 'flex items-center justify-center'
export const primary = referencePrimaryActionStyles
