import type { TwitterProfileBioLink } from '@app/common/features/page-interactions/types'

export type PlainTextSegment =
    | { kind: 'text'; text: string }
    | { kind: 'link'; text: string; href: string }

export type PlainTextLinkOptions = {
    /** Short links (t.co) and the links that they stand for. */
    urlMappings?: TwitterProfileBioLink[]
    /** Shows a link as its resolved address without `https://`. */
    displayLinksWithoutProtocol?: boolean
    /** Links each @handle to its X profile. */
    autoLinkTwitterMentions?: boolean
}

// An address up to white space, without trailing punctuation.
const URL_PATTERN = /https?:\/\/[^\s<>"]*[^\s<>".,:;!?'")\]]/g
const MENTION_PATTERN = /(^|[^/\w])@([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_])/g

/** Saved text sometimes holds escaped line breaks (`\n` as two characters). */
export const normalizePlainText = (text: string): string =>
    text.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n')

const splitMentions = (
    text: string,
    segments: PlainTextSegment[],
    options: PlainTextLinkOptions,
) => {
    if (!options.autoLinkTwitterMentions) {
        segments.push({ kind: 'text', text })
        return
    }
    let lastIndex = 0
    for (const match of text.matchAll(MENTION_PATTERN)) {
        const mentionStart = (match.index ?? 0) + (match[1] ?? '').length
        const mention = `@${match[2]}`
        if (mentionStart > lastIndex) {
            segments.push({
                kind: 'text',
                text: text.slice(lastIndex, mentionStart),
            })
        }
        segments.push({
            kind: 'link',
            text: mention,
            href: `https://x.com/${match[2]}`,
        })
        lastIndex = mentionStart + mention.length
    }
    if (lastIndex < text.length) {
        segments.push({ kind: 'text', text: text.slice(lastIndex) })
    }
}

/**
 * The parts of plain text as a card shows them: text, and each web address
 * (and each @handle, when asked) as a link with the label that it shows.
 */
export const getPlainTextSegments = (
    rawText: string,
    options: PlainTextLinkOptions,
): PlainTextSegment[] => {
    const text = normalizePlainText(rawText)
    const segments: PlainTextSegment[] = []
    let lastIndex = 0
    for (const match of text.matchAll(URL_PATTERN)) {
        const start = match.index ?? 0
        if (start > lastIndex) {
            splitMentions(text.slice(lastIndex, start), segments, options)
        }
        const href =
            options.urlMappings?.find((link) => link.short_url === match[0])
                ?.expanded_url ?? match[0]
        segments.push({
            kind: 'link',
            href,
            text: options.displayLinksWithoutProtocol
                ? href.replace(/^https?:\/\//i, '')
                : match[0],
        })
        lastIndex = start + match[0].length
    }
    if (lastIndex < text.length) {
        splitMentions(text.slice(lastIndex), segments, options)
    }
    return segments
}

export const getPlainTextShownText = (segments: PlainTextSegment[]): string =>
    segments.map((segment) => segment.text).join('')
