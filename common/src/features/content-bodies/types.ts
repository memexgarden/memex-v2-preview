// Large content bodies (stored page HTML, legacy full text and media
// transcripts) live in Memex object storage, not in
// `content_entities.metadata`. Metadata keeps a small reference in the body's
// place: `html_ref` and `full_text_ref` at the top level, and `transcript_ref`
// on each `media[i]` entry. Readers that need a body ask for it explicitly and
// get it back in its old place (`html`, `full_text`, `media[i].transcript`).

export const CONTENT_BODIES_STORAGE_BUCKET = 'content-bodies'

export type ContentBodyKind = 'html' | 'full-text' | 'transcript'

export interface ContentBodyRef {
    // Object name in the content-bodies bucket:
    // `<content entity id>/<kind>/<sha256>.<extension>`.
    path: string
    bytes: number
    sha256: string
}

export interface TranscriptBodyRef extends ContentBodyRef {
    // Languages with at least one segment in the stored body, for existence
    // checks without loading it. Empty when the transcript has no segments.
    languages: string[]
}

export interface ContentBodyHydrationOptions {
    // Loads `html` and `full_text` from `html_ref` and `full_text_ref`.
    html?: boolean
    // Loads `media[i].transcript` from `media[i].transcript_ref`.
    transcripts?: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isContentBodyRef(value: unknown): value is ContentBodyRef {
    return (
        isRecord(value) &&
        typeof value.path === 'string' &&
        typeof value.sha256 === 'string' &&
        typeof value.bytes === 'number'
    )
}

export function isTranscriptBodyRef(
    value: unknown,
): value is TranscriptBodyRef {
    return (
        isRecord(value) &&
        Array.isArray(value.languages) &&
        isContentBodyRef(value)
    )
}

// True when a stored transcript has at least one segment.
export function transcriptRefHasSegments(value: unknown): boolean {
    return isTranscriptBodyRef(value) && value.languages.length > 0
}
