export type CreatePostParams = {
    text: string
    inReplyToTweetId?: string
}

export interface TwitterBotServiceInterface {
    getWebhookCrcResponseToken(crcToken: string): string | null
    verifyWebhookSignature(
        rawBody: string,
        signatureHeader: string | null,
    ): boolean
    createPost(params: CreatePostParams): Promise<{ id: string }>
}

export interface TwitterBotBackgroundTaskServiceInterface {
    waitUntil(promise: Promise<unknown>): void
}
