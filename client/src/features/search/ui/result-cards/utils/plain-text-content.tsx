import { cn } from '@/features/core/ui/coss/lib/utils'
import { forwardRef, type CSSProperties, type HTMLAttributes } from 'react'
import { HighlightedText } from '../utils'
import { INLINE_TEXT_LINKS_CLASS, TextLink } from './markdown-elements'
import {
    getPlainTextSegments,
    type PlainTextLinkOptions,
} from './plain-text-segments'

type PlainTextContentProps = PlainTextLinkOptions & {
    text?: string | null
    query: string
    clampLines?: number
    containerProps?: HTMLAttributes<HTMLDivElement> &
        Record<`data-${string}`, string | undefined>
}

/**
 * Text that is not Markdown (captions, posts, bios), with its line breaks,
 * web addresses as links and the query highlighted.
 */
export const PlainTextContent = forwardRef<
    HTMLDivElement,
    PlainTextContentProps
>(({ text, query, clampLines, containerProps, ...linkOptions }, ref) => (
    <div
        {...containerProps}
        ref={ref}
        className={cn(
            'w-full wrap-anywhere break-words whitespace-pre-line',
            INLINE_TEXT_LINKS_CLASS,
            clampLines != null &&
                'line-clamp-(--markdown-lines) max-h-(--markdown-max-height)',
            containerProps?.className,
        )}
        style={
            {
                '--markdown-lines': clampLines,
                '--markdown-max-height':
                    clampLines != null
                        ? `calc(${clampLines} * 1.7em + 0.35em)`
                        : undefined,
                ...containerProps?.style,
            } as CSSProperties
        }
    >
        {getPlainTextSegments(text ?? '', linkOptions).map((segment, index) =>
            segment.kind === 'link' ? (
                <TextLink key={index} href={segment.href}>
                    <HighlightedText text={segment.text} query={query} />
                </TextLink>
            ) : (
                <HighlightedText
                    key={index}
                    text={segment.text}
                    query={query}
                />
            ),
        )}
    </div>
))

PlainTextContent.displayName = 'PlainTextContent'
