import type { ReactNode } from 'react'

/** A Markdown heading keeps the body size and line height, in a heavier weight. */
export const MARKDOWN_HEADING_CLASS = 'font-semibold'
/** The inline start padding of a Markdown list (`ps-6`); its markers sit outside. */
export const MARKDOWN_LIST_INDENT_PX = 24

export const getMarkdownListClass = (ordered: boolean): string =>
    ordered ? 'list-decimal ps-6' : 'list-disc ps-6'

/**
 * Inline text links in running text, the way coss styles them in
 * `EmptyDescription` (`coss/empty.tsx`): underlined, offset by 4, primary on
 * hover. A text container takes this class, so its links stay plain `<a>`
 * elements in the line, in the text's font and line height.
 */
export const INLINE_TEXT_LINKS_CLASS =
    '[&_a]:underline [&_a]:underline-offset-4 [&_a:hover]:text-primary'

/**
 * A link or an @mention in card text: a native inline `<a>`. Its container
 * takes `INLINE_TEXT_LINKS_CLASS`.
 */
export const TextLink = ({
    href,
    children,
}: {
    href: string
    children: ReactNode
}) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
    </a>
)
