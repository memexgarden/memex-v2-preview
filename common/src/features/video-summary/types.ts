export type StructuredVideoSummarySignalTag =
    | 'spicy'
    | 'novel'
    | 'hidden_knowledge'
    | 'insider'
    | 'backstory'
    | 'gossip'
    | 'practical'
    | 'metric'
    | 'example'
    | 'announcement'
    | 'context'

export interface StructuredVideoSummaryEvidenceFragment {
    text: string
    sources: number[]
}

export interface StructuredVideoSummaryPoint {
    text: string
    signal_tags: StructuredVideoSummarySignalTag[]
    sources: number[]
    evidence_fragments: StructuredVideoSummaryEvidenceFragment[]
}

export interface StructuredVideoSummary {
    version: 1
    generated_at: number
    source_language: string
    overview: string
    interesting_points: StructuredVideoSummaryPoint[]
    practical_takeaways: StructuredVideoSummaryPoint[]
    supporting_context: StructuredVideoSummaryPoint[]
}

export interface StructuredVideoChapter {
    start: number
    end: number | null
    title: string
    summary: string
    sources: number[]
}

export interface StructuredVideoChapters {
    version: 1
    generated_at: number
    language: string
    source_language: string
    chapters: StructuredVideoChapter[]
}

export type LocalizedStructuredVideoSummaryData = Record<
    string,
    StructuredVideoSummary
>
export type LocalizedStructuredVideoChapterData = Record<
    string,
    StructuredVideoChapters
>
