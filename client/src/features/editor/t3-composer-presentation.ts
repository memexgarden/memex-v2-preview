// Reviewed: RX-06
export const EDITOR_RICH_TEXT_CLASS_NAMES = [
    '[&_.ProseMirror]:font-normal [&_.ProseMirror]:leading-relaxed [&_.ProseMirror]:[font-variant-ligatures:normal] [&_.ProseMirror]:[font-feature-settings:normal] [&_.ProseMirror]:[word-spacing:0.01px] [&_.ProseMirror_p]:m-0 [&_.ProseMirror>:first-child]:mt-0 [&_.ProseMirror>:last-child]:mb-0',
    '[&_.ProseMirror_:is(h1,h2,h3,h4,h5,h6)]:mb-2 [&_.ProseMirror_:is(h1,h2,h3,h4,h5,h6)]:mt-5 [&_.ProseMirror_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_.ProseMirror_:is(h1,h2,h3,h4,h5,h6)]:leading-[1.3] [&_.ProseMirror_:is(h1,h2,h3,h4,h5,h6)]:text-foreground [&_.ProseMirror_:is(h1,h2,h3,h4,h5,h6):first-child]:mt-0 [&_.ProseMirror_h1]:text-xl [&_.ProseMirror_h2]:text-lg [&_.ProseMirror_h3]:text-base [&_.ProseMirror_:is(h4,h5,h6)]:text-sm [&_.ProseMirror_h6]:text-muted-foreground',
    '[&_.ProseMirror_ul]:my-[0.65rem] [&_.ProseMirror_ul]:list-disc [&_.ProseMirror_ul]:ps-[max(1.25rem,2ch)] [&_.ProseMirror_ol]:my-[0.65rem] [&_.ProseMirror_ol]:list-decimal [&_.ProseMirror_ol]:ps-[max(1.25rem,3ch)] [&_.ProseMirror_ol>li::marker]:tabular-nums [&_.ProseMirror_ul_ul]:list-[circle] [&_.ProseMirror_ul_ul_ul]:list-[square]',
    '[&_.ProseMirror_blockquote]:my-[0.65rem] [&_.ProseMirror_blockquote]:border-s-2 [&_.ProseMirror_blockquote]:border-foreground/35 [&_.ProseMirror_blockquote]:ps-[0.8rem] [&_.ProseMirror_blockquote]:text-inherit [&_.ProseMirror_hr]:my-[0.65rem] [&_.ProseMirror_hr]:border-border dark:[&_.ProseMirror_hr]:border-muted-foreground [&_.ProseMirror_strong]:font-bold [&_.ProseMirror_a]:text-info-foreground [&_.ProseMirror_a]:no-underline',
    '[&_.ProseMirror_:not(pre)>code]:rounded-[0.3em] [&_.ProseMirror_:not(pre)>code]:bg-muted-foreground/12 [&_.ProseMirror_:not(pre)>code]:px-[0.25em] [&_.ProseMirror_:not(pre)>code]:py-[0.05em] [&_.ProseMirror_:not(pre)>code]:font-mono [&_.ProseMirror_:not(pre)>code]:text-[0.92em] [&_.ProseMirror_pre]:my-[0.65rem] [&_.ProseMirror_pre]:max-w-full [&_.ProseMirror_pre]:overflow-x-auto [&_.ProseMirror_pre]:rounded-lg [&_.ProseMirror_pre]:border [&_.ProseMirror_pre]:border-border [&_.ProseMirror_pre]:bg-muted [&_.ProseMirror_pre]:px-[0.9rem] [&_.ProseMirror_pre]:py-[0.8rem] [&_.ProseMirror_pre]:font-mono [&_.ProseMirror_pre]:[scrollbar-width:thin] [&_.ProseMirror_pre_code]:border-0 [&_.ProseMirror_pre_code]:bg-transparent [&_.ProseMirror_pre_code]:p-0',
    '[&_.ProseMirror_ul[data-type=taskList]]:m-0 [&_.ProseMirror_ul[data-type=taskList]]:list-none [&_.ProseMirror_ul[data-type=taskList]]:p-0 [&_.ProseMirror_ul[data-type=taskList]_ul[data-type=taskList]]:ps-[1.375rem] [&_.ProseMirror_li[data-checked]]:m-0 [&_.ProseMirror_li[data-checked]]:flex [&_.ProseMirror_li[data-checked]]:items-start [&_.ProseMirror_li[data-checked]]:gap-2 [&_.ProseMirror_li[data-checked]]:p-0 [&_.ProseMirror_li[data-checked]>label]:flex [&_.ProseMirror_li[data-checked]>label]:h-lh [&_.ProseMirror_li[data-checked]>label]:flex-none [&_.ProseMirror_li[data-checked]>label]:cursor-pointer [&_.ProseMirror_li[data-checked]>label]:items-center [&_.ProseMirror_li[data-checked]>label_input]:m-0 [&_.ProseMirror_li[data-checked]>label_input]:block [&_.ProseMirror_li[data-checked]>label_input]:size-[0.95rem] [&_.ProseMirror_li[data-checked]>label_input]:cursor-pointer [&_.ProseMirror_li[data-checked]>div]:min-w-0 [&_.ProseMirror_li[data-checked]>div]:flex-1 [&_.ProseMirror_li[data-checked]>div>p]:m-0',
]

// Only document descendant selectors belong here. The chunk utility sheet that
// the build compiles from these literals then cannot change the cascade on the
// surrounding page.
export const editorDocumentClasses = {
    selection: [
        '[&_.ProseMirror]:outline-none',
        '[&_.ProseMirror_.ProseMirror-selectednode]:outline [&_.ProseMirror_.ProseMirror-selectednode]:outline-ring',
    ],
    document:
        '[&_.ProseMirror]:relative [&_.ProseMirror]:h-auto [&_.ProseMirror]:whitespace-pre-wrap',
    chat: [
        '[&_.ProseMirror]:block [&_.ProseMirror]:wrap-break-word [&_.ProseMirror]:bg-transparent',
        '[&_.ProseMirror>p]:my-0',
    ],
    notes: '[&_.ProseMirror]:flex-1 [&_.ProseMirror]:px-3 [&_.ProseMirror]:py-2 [&_.ProseMirror]:min-h-12 [&_.ProseMirror]:whitespace-break-spaces',
    editableChat:
        '[&_.ProseMirror]:-m-1 [&_.ProseMirror]:max-h-52 [&_.ProseMirror]:min-h-[calc(2lh+--spacing(2))] [&_.ProseMirror]:overflow-y-auto [&_.ProseMirror]:p-1',
    readOnlyChat:
        '[&_.ProseMirror]:m-0 [&_.ProseMirror]:min-h-0 [&_.ProseMirror]:max-h-none [&_.ProseMirror]:overflow-visible [&_.ProseMirror]:p-0',
    nodeViews: [
        "[&_.ProseMirror_[contenteditable='false']]:whitespace-normal",
        "[&_.ProseMirror_[contenteditable='false']_[contenteditable='true']]:whitespace-pre-wrap",
        '[&_.ProseMirror_.memex-voice-processing-placeholder]:inline-flex [&_.ProseMirror_.memex-voice-processing-placeholder]:items-center [&_.ProseMirror_.memex-voice-processing-placeholder]:gap-1 [&_.ProseMirror_.memex-voice-processing-placeholder]:mx-1 [&_.ProseMirror_.memex-voice-processing-placeholder]:px-2 [&_.ProseMirror_.memex-voice-processing-placeholder]:py-1 [&_.ProseMirror_.memex-voice-processing-placeholder]:select-none [&_.ProseMirror_.memex-voice-processing-placeholder]:pointer-events-none',
        "[&_.ProseMirror_.memex-voice-processing-placeholder::before]:content-[''] [&_.ProseMirror_.memex-voice-processing-placeholder::before]:w-1.5 [&_.ProseMirror_.memex-voice-processing-placeholder::before]:h-1.5",
        '[&_.ProseMirror_.memex-reference-pill]:flex [&_.ProseMirror_.memex-reference-pill]:items-center [&_.ProseMirror_.memex-reference-pill]:cursor-pointer [&_.ProseMirror_.memex-reference-pill]:select-none [&_.ProseMirror_.memex-reference-pill]:w-full [&_.ProseMirror_.memex-reference-pill]:box-border [&_.ProseMirror_.memex-reference-pill]:p-1 [&_.ProseMirror_.memex-reference-pill]:mb-2',
        '[&_.ProseMirror_.memex-reference-pill--small-content]:px-2 [&_.ProseMirror_.memex-reference-pill--small-content]:whitespace-nowrap [&_.ProseMirror_.memex-reference-pill--small-content]:inline-flex [&_.ProseMirror_.memex-reference-pill--small-content]:items-center [&_.ProseMirror_.memex-reference-pill--small-content]:min-h-5 [&_.ProseMirror_.memex-reference-pill--small-content]:w-fit [&_.ProseMirror_.memex-reference-pill--small-content]:box-border [&_.ProseMirror_.memex-reference-pill--small-content]:mx-0.5 [&_.ProseMirror_.memex-reference-pill--small-content]:cursor-pointer',
        '[&_.ProseMirror_.memex-reference-pill--small-content_.memex-reference-counter]:w-auto [&_.ProseMirror_.memex-reference-pill--small-content_.memex-reference-counter]:h-auto',
        '[&_.ProseMirror_span.memex-reference:not([data-type]):not([data-node-view-wrapper])]:px-2 [&_.ProseMirror_span.memex-reference:not([data-type]):not([data-node-view-wrapper])]:whitespace-nowrap [&_.ProseMirror_span.memex-reference:not([data-type]):not([data-node-view-wrapper])]:inline-flex [&_.ProseMirror_span.memex-reference:not([data-type]):not([data-node-view-wrapper])]:items-center [&_.ProseMirror_span.memex-reference:not([data-type]):not([data-node-view-wrapper])]:min-h-5 [&_.ProseMirror_span.memex-reference:not([data-type]):not([data-node-view-wrapper])]:w-fit [&_.ProseMirror_span.memex-reference:not([data-type]):not([data-node-view-wrapper])]:box-border [&_.ProseMirror_span.memex-reference:not([data-type]):not([data-node-view-wrapper])]:mx-0.5 [&_.ProseMirror_span.memex-reference:not([data-type]):not([data-node-view-wrapper])]:cursor-pointer',
        '[&_.ProseMirror_.memex-reference-pill--small-image]:w-fit [&_.ProseMirror_.memex-reference-pill--small-image]:h-5 [&_.ProseMirror_.memex-reference-pill--small-image]:px-4 [&_.ProseMirror_.memex-reference-pill--small-image]:inline-flex',
        '[&_.ProseMirror_.memex-reference-pill--big-content]:w-full [&_.ProseMirror_.memex-reference-pill--big-content]:px-3 [&_.ProseMirror_.memex-reference-pill--big-content]:gap-2',
        '[&_.ProseMirror_.memex-reference-pill--big-youtube]:w-full [&_.ProseMirror_.memex-reference-pill--big-youtube]:px-3 [&_.ProseMirror_.memex-reference-pill--big-youtube]:gap-1 [&_.ProseMirror_.memex-reference-pill--big-youtube]:justify-between',
        "[&_.ProseMirror_.memex-reference-pill--big-youtube[data-inline-youtube-embed='true']]:p-0 [&_.ProseMirror_.memex-reference-pill--big-youtube[data-inline-youtube-embed='true']]:gap-0",
        '[&_.ProseMirror_.memex-reference-pill--small-text-selector]:px-3.5 [&_.ProseMirror_.memex-reference-pill--small-text-selector]:whitespace-nowrap [&_.ProseMirror_.memex-reference-pill--small-text-selector]:inline-flex [&_.ProseMirror_.memex-reference-pill--small-text-selector]:items-center [&_.ProseMirror_.memex-reference-pill--small-text-selector]:min-h-5 [&_.ProseMirror_.memex-reference-pill--small-text-selector]:box-border [&_.ProseMirror_.memex-reference-pill--small-text-selector]:mx-0.5 [&_.ProseMirror_.memex-reference-pill--small-text-selector]:relative [&_.ProseMirror_.memex-reference-pill--small-text-selector]:w-fit',
        '[&_.ProseMirror_.memex-reference-pill--big-text-selector]:w-full [&_.ProseMirror_.memex-reference-pill--big-text-selector]:mb-1 [&_.ProseMirror_.memex-reference-pill--big-text-selector]:p-0 [&_.ProseMirror_.memex-reference-pill--big-text-selector]:box-border [&_.ProseMirror_.memex-reference-pill--big-text-selector]:flex-col [&_.ProseMirror_.memex-reference-pill--big-text-selector]:items-start [&_.ProseMirror_.memex-reference-pill--big-text-selector]:gap-0 [&_.ProseMirror_.memex-reference-pill--big-text-selector]:relative',
        '[&_.ProseMirror_.memex-reference-pill--tag]:mr-1 [&_.ProseMirror_.memex-reference-pill--tag]:inline-flex [&_.ProseMirror_.memex-reference-pill--tag]:px-1.5 [&_.ProseMirror_.memex-reference-pill--tag]:w-fit [&_.ProseMirror_.memex-reference-pill--tag]:h-6 [&_.ProseMirror_.memex-reference-pill--tag]:items-center [&_.ProseMirror_.memex-reference-pill--tag]:justify-center [&_.ProseMirror_.memex-reference-pill--tag]:gap-1',
        '[&_.ProseMirror_.memex-reference-counter]:w-4 [&_.ProseMirror_.memex-reference-counter]:h-4 [&_.ProseMirror_.memex-reference-counter]:flex [&_.ProseMirror_.memex-reference-counter]:items-center [&_.ProseMirror_.memex-reference-counter]:justify-center',
        '[&_.ProseMirror_.memex-reference-favicon]:w-4 [&_.ProseMirror_.memex-reference-favicon]:h-4 [&_.ProseMirror_.memex-reference-favicon]:mr-1 [&_.ProseMirror_.memex-reference-favicon]:shrink-0 [&_.ProseMirror_.memex-reference-favicon]:flex [&_.ProseMirror_.memex-reference-favicon]:items-center [&_.ProseMirror_.memex-reference-favicon]:justify-center',
        '[&_.ProseMirror_.memex-reference-icon]:flex [&_.ProseMirror_.memex-reference-icon]:items-center [&_.ProseMirror_.memex-reference-icon]:justify-center [&_.ProseMirror_.memex-reference-icon]:w-5 [&_.ProseMirror_.memex-reference-icon]:h-5',
        '[&_.ProseMirror_.memex-reference-title]:whitespace-nowrap [&_.ProseMirror_.memex-reference-title]:overflow-hidden [&_.ProseMirror_.memex-reference-title]:text-ellipsis',
        '[&_.ProseMirror_pre]:whitespace-pre-wrap',
        '[&_img.ProseMirror-separator]:inline! [&_img.ProseMirror-separator]:m-0! [&_img.ProseMirror-separator]:w-0! [&_img.ProseMirror-separator]:h-0!',
        '[&_.ProseMirror-gapcursor]:hidden [&_.ProseMirror-gapcursor]:pointer-events-none [&_.ProseMirror-gapcursor]:absolute [&_.ProseMirror-gapcursor]:m-0',
        "[&_.ProseMirror-gapcursor::after]:content-[''] [&_.ProseMirror-gapcursor::after]:block [&_.ProseMirror-gapcursor::after]:absolute [&_.ProseMirror-gapcursor::after]:-top-0.5 [&_.ProseMirror-gapcursor::after]:w-5",
        '[&_.ProseMirror-focused_.ProseMirror-gapcursor]:block',
        '[&_.ProseMirror:not(.ProseMirror-focused)_.ProseMirror-trailingBreak]:hidden',
        '[&_.ProseMirror_.search-highlight]:px-0.5',
        '[&_.ProseMirror_.tiptap-mathematics-render]:inline-flex [&_.ProseMirror_.tiptap-mathematics-render]:items-center [&_.ProseMirror_.tiptap-mathematics-render]:max-w-full',
        "[&_.ProseMirror_.tiptap-mathematics-render[data-type='block-math']]:flex [&_.ProseMirror_.tiptap-mathematics-render[data-type='block-math']]:justify-center [&_.ProseMirror_.tiptap-mathematics-render[data-type='block-math']]:overflow-x-auto [&_.ProseMirror_.tiptap-mathematics-render[data-type='block-math']]:my-2",
        '[&_.ProseMirror_p.is-editor-empty:first-child::before]:content-[attr(data-placeholder)] [&_.ProseMirror_p.is-editor-empty:first-child::before]:pointer-events-none [&_.ProseMirror_p.is-editor-empty:first-child::before]:float-left [&_.ProseMirror_p.is-editor-empty:first-child::before]:text-muted-foreground/72 [&_.ProseMirror_p.is-editor-empty:first-child::before]:h-0',
        '[&_.ProseMirror_.stream-text]:inline',
    ],
    reducedMotion:
        'motion-reduce:[&_.memex-voice-processing-placeholder::before]:opacity-100',
    tables: [
        '[&_.ProseMirror_.tableWrapper]:my-2 [&_.ProseMirror_.tableWrapper]:overflow-x-auto',
        '[&_.ProseMirror_table]:w-full [&_.ProseMirror_table]:border-collapse [&_.ProseMirror_table]:text-sm',
        '[&_.ProseMirror_:is(th,td)]:border [&_.ProseMirror_:is(th,td)]:border-border [&_.ProseMirror_:is(th,td)]:px-2 [&_.ProseMirror_:is(th,td)]:py-1 [&_.ProseMirror_:is(th,td)]:align-top',
        '[&_.ProseMirror_th]:bg-muted [&_.ProseMirror_th]:font-medium [&_.ProseMirror_th]:text-left',
        '[&_.ProseMirror_p[data-text-align=left]]:text-left',
        '[&_.ProseMirror_p[data-text-align=center]]:text-center',
        '[&_.ProseMirror_p[data-text-align=right]]:text-right',
        '[&_.ProseMirror_p[data-text-align=justify]]:text-justify',
        '[&_.ProseMirror_.memex-chip-range-selected]:bg-accent',
    ],
    gapCursor: [
        '[&_img.ProseMirror-separator]:inline! [&_img.ProseMirror-separator]:m-0! [&_img.ProseMirror-separator]:w-0! [&_img.ProseMirror-separator]:h-0!',
        '[&_.ProseMirror-gapcursor]:hidden [&_.ProseMirror-gapcursor]:pointer-events-none [&_.ProseMirror-gapcursor]:absolute [&_.ProseMirror-gapcursor]:m-0',
        "[&_.ProseMirror-gapcursor::after]:content-[''] [&_.ProseMirror-gapcursor::after]:block [&_.ProseMirror-gapcursor::after]:absolute [&_.ProseMirror-gapcursor::after]:-top-0.5 [&_.ProseMirror-gapcursor::after]:w-5",
        '[&_.ProseMirror-focused_.ProseMirror-gapcursor]:block',
        '[&_.ProseMirror:not(.ProseMirror-focused)_.ProseMirror-trailingBreak]:hidden',
    ],
    search: '[&_.ProseMirror]:whitespace-nowrap [&_.ProseMirror]:overflow-hidden [&_.ProseMirror]:text-ellipsis',
}
