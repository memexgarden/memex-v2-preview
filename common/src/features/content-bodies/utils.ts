import {
    isContentBodyRef,
    isTranscriptBodyRef,
    type ContentBodyKind,
    type ContentBodyRef,
} from './types'

export {
    isContentBodyRef,
    isTranscriptBodyRef,
    transcriptRefHasSegments,
} from './types'

const CONTENT_BODY_EXTENSIONS: Record<ContentBodyKind, string> = {
    html: 'html',
    'full-text': 'txt',
    transcript: 'json',
}

export const CONTENT_BODY_CONTENT_TYPES: Record<ContentBodyKind, string> = {
    html: 'text/html; charset=utf-8',
    'full-text': 'text/plain; charset=utf-8',
    transcript: 'application/json',
}

// Top-level metadata keys whose values move to object storage.
export const INLINE_CONTENT_BODY_KEYS = ['html', 'full_text'] as const

// Legacy metadata keys removed on every write: `full_html` duplicated `html`,
// and `entities` held nested copies of other entities.
export const DROPPED_LEGACY_METADATA_KEYS = ['full_html', 'entities'] as const

export function buildContentBodyObjectPath(
    contentEntityId: string,
    kind: ContentBodyKind,
    sha256: string,
): string {
    return `${contentEntityId}/${kind}/${sha256}.${CONTENT_BODY_EXTENSIONS[kind]}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// True when a media entry has a transcript, inline (loaded) or stored.
export function mediaEntryHasTranscript(entry: unknown): boolean {
    return (
        isRecord(entry) &&
        (isRecord(entry.transcript) ||
            isTranscriptBodyRef(entry.transcript_ref))
    )
}

// Every body reference held by a metadata object (or a flattened entity).
export function listContentBodyRefs(metadata: unknown): ContentBodyRef[] {
    if (!isRecord(metadata)) return []
    const refs: ContentBodyRef[] = []
    if (isContentBodyRef(metadata.html_ref)) refs.push(metadata.html_ref)
    if (isContentBodyRef(metadata.full_text_ref)) {
        refs.push(metadata.full_text_ref)
    }
    if (Array.isArray(metadata.media)) {
        for (const entry of metadata.media) {
            if (isRecord(entry) && isContentBodyRef(entry.transcript_ref)) {
                refs.push(entry.transcript_ref)
            }
        }
    }
    return refs
}

export function hasInlineContentBodies(metadata: unknown): boolean {
    if (!isRecord(metadata)) return false
    if (
        [...INLINE_CONTENT_BODY_KEYS, ...DROPPED_LEGACY_METADATA_KEYS].some(
            (key) => key in metadata,
        ) ||
        'transcript' in metadata
    ) {
        return true
    }
    return (
        Array.isArray(metadata.media) &&
        metadata.media.some((entry) => isRecord(entry) && 'transcript' in entry)
    )
}
