export interface TwitterContentEntityRow {
    id: string
    type: string
    metadata: unknown
    external_id: string | null
    user_id: string | null
}

export interface TwitterProfileContentEntityRow {
    id: string
    type: string
    metadata: unknown
}

export interface TwitterStorageInterface {
    getTweetContentEntity(
        entityId: string,
    ): Promise<TwitterContentEntityRow | null>
    getTweetMetadata(entityId: string): Promise<unknown | null>
    getTwitterProfileContentEntity(
        entityId: string,
    ): Promise<TwitterProfileContentEntityRow | null>
    getRecentTwitterMentionReplyTweetIds(
        limit: number,
    ): Promise<Array<string | null>>
    hasImageAsset(objectPath: string): Promise<boolean>
    uploadImageAsset(params: {
        objectPath: string
        bytes: Uint8Array
        contentType: string
    }): Promise<void>
}
