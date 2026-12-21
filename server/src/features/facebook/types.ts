export interface FacebookServiceInterface {
    fetchPost(postUrl: string): Promise<unknown>
    fetchRemoteAsset(
        sourceUrl: string,
    ): Promise<{ bytes: Uint8Array; contentType: string }>
}

export type { FacebookContentEnrichmentCollaborators } from './content-enrichment'
