// Reviewed: RX-06
export const MARKDOWN_ROOT_CLASS_NAME =
    'chat-markdown w-full min-w-0 max-w-full text-base leading-relaxed text-foreground/90 [overflow-wrap:anywhere] [word-break:break-word] [&>:first-child]:mt-0 [&>:last-child]:mb-0 [&_ul_ul]:list-[circle] [&_ul_ul_ul]:list-[square] [&_ol_ol]:list-[lower-alpha] [&_ol_ol_ol]:list-[lower-roman] [&_strong]:font-bold [&_section[data-footnotes]]:mt-5 [&_section[data-footnotes]]:border-t [&_section[data-footnotes]]:border-border [&_section[data-footnotes]]:pt-3 [&_section[data-footnotes]]:text-xs [&_section[data-footnotes]]:text-muted-foreground [&_section[data-footnotes]_ol]:my-0 [&_section[data-footnotes]_li+li]:mt-[0.35rem]'

export const MARKDOWN_HEADING_CLASS_NAME =
    'mb-2 mt-5 font-semibold leading-[1.3] text-foreground'

export const MARKDOWN_LINK_CLASS_NAME =
    'text-info-foreground no-underline [background-position:left_bottom] [background-repeat:repeat-x] [background-size:4px_2px] hover:[background-image:radial-gradient(circle,currentColor_0.75px,transparent_1px)] focus-visible:[background-image:radial-gradient(circle,currentColor_0.75px,transparent_1px)] focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-ring [&[data-footnote-ref]]:inline-flex [&[data-footnote-ref]]:min-w-4 [&[data-footnote-ref]]:items-center [&[data-footnote-ref]]:justify-center [&[data-footnote-ref]]:rounded [&[data-footnote-ref]]:text-[0.6875rem] [&[data-footnote-ref]]:font-semibold [&[data-footnote-backref]]:inline-flex [&[data-footnote-backref]]:min-w-4 [&[data-footnote-backref]]:items-center [&[data-footnote-backref]]:justify-center [&[data-footnote-backref]]:rounded [&[data-footnote-backref]]:text-[0.6875rem] [&[data-footnote-backref]]:font-semibold'

export const MARKDOWN_TABLE_CELL_CLASS_NAME =
    'max-w-96 border-b border-border/60 px-3 py-[0.45rem] text-start align-top text-pretty [overflow-wrap:break-word] first:ps-0 last:pe-0 [&:has([data-markdown-math])]:max-w-none'

export function orderedListGutterStyle(
    itemValues: ReadonlyArray<unknown>,
    start: unknown,
): { '--list-gutter': string } | undefined {
    const parsedStart = Number.parseInt(String(start ?? 1), 10)
    let number = Number.isNaN(parsedStart) ? 1 : parsedStart
    let markerWidth = String(number).length
    for (const value of itemValues) {
        const written = Number.parseInt(String(value ?? ''), 10)
        if (!Number.isNaN(written)) number = written
        markerWidth = Math.max(markerWidth, String(number).length)
        number += 1
    }
    if (markerWidth <= 1) return undefined
    return { '--list-gutter': `${markerWidth + 2}ch` }
}
