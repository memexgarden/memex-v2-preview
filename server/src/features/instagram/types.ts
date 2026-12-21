import type {
    AvatarMediaEntry,
    ImageMediaEntry,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'

export type InstagramAnalyzableMedia =
    | ImageMediaEntry
    | AvatarMediaEntry
    | VideoMediaEntry

export type InstagramMediaPersistenceInput = {
    callerId: string | null
    media: InstagramAnalyzableMedia[]
    contentType: 'instagram' | 'instagramProfile'
    entityId: string
}

export interface InstagramServiceInterface {
    fetchContent(contentUrl: string): Promise<unknown>
    fetchProfile(username: string): Promise<unknown>
    fetchRemoteAsset(
        sourceUrl: string,
    ): Promise<{ bytes: Uint8Array; contentType: string }>
}
