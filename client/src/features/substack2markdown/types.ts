export interface SubstackPostArtifact {
    url: string
    canonicalUrl: string
    title: string
    subtitle?: string
    description?: string
    author?: string
    publishedText?: string
    coverImage?: string
    likeCount?: string
    markdown: string
    cleanedHtml: string
    cleanedText: string
    externalId?: string
    sourceMetadata: Record<string, unknown>
}

export type SubstackBrowserParser = Pick<
    typeof import('./browser'),
    | 'getPublicationUrl'
    | 'verifySubstackPublication'
    | 'isPostUrl'
    | 'scrapeSubstackArtifacts'
    | 'artifactFromHtml'
>
