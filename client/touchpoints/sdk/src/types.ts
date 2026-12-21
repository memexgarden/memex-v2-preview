export type JsonPrimitive = string | number | boolean | null

export type JsonValue =
    | JsonPrimitive
    | JsonValue[]
    | { [key: string]: JsonValue | undefined }

export type MemexRecord = Record<string, unknown>

export const MEMEX_CONTENT_ENTITY_TYPES = [
    'web',
    'pdf',
    'youtube',
    'twitter',
    'instagram',
    'tiktok',
    'facebook',
    'linkedin',
    'pinterest',
    'reddit',
    'chatgpt',
    'claude',
    'annotation',
    'image',
    'transcribedMedia',
    'selector',
    'chatThread',
    'twitterProfile',
    'subreddit',
    'youtubeChannel',
    'substack',
    'substackPublication',
    'youtubeShorts',
    'instagramProfile',
    'rumble',
    'rumbleChannel',
    'linkedinProfile',
    'linkedinCompany',
    'book',
    'audiobook',
] as const

export type MemexContentEntityType = (typeof MEMEX_CONTENT_ENTITY_TYPES)[number]

export type ContentEntity = {
    id: string
    type: string
    created_at?: number | string
    updated_at?: number | string
    user_id?: string
    userLibraryId?: string
    external_id?: string
    url?: string
    tag_ids?: string[]
    reference_content_ids?: string[]
    metadata?: Record<string, unknown>
    [key: string]: unknown
}

export type TagEntity = {
    id: string
    name: string
    created_at?: number | string
    updated_at?: number | string
    type?: 'tag' | 'folder'
    special_type?: string
    [key: string]: unknown
}

export type AvailablePlan = {
    id: string
    tierId:
        | 'starter'
        | 'reader'
        | 'unlimited'
        | 'analyst'
        | 'creator'
        | 'lifetime'
    planName: string
    pricingMode: 'payg' | 'subscription' | 'topup' | 'lifetime'
    billingPeriod: 'one_time' | 'monthly' | 'yearly'
    variantId: string | number
    currency: 'USD'
    amount: number
    usageBalanceMicrosIncluded: number
    isSubscription: boolean
    isPublic?: boolean
    setsCurrentPlan?: boolean
    topUpForPlanId?: string
    productId?: string | number
}

export type AvailablePlansOutput = {
    environment: 'production' | 'development' | 'unknown'
    isProduction: boolean
    defaultPlanId?: string
    plans: AvailablePlan[]
    recoveryHint: string
}

export type AgentCreateUserInput = {
    targetUserEmail: string
    targetUserName?: string
    targetUserPicture?: string
}

export type AgentCreateUserOutput = {
    userId: string
    userEmail: string
    isNewUser: true
    apiKey: string
    recoveryHint: string
}

export type GetAvailableTagNamesOutput = {
    tagNames: string[]
}

export type SaveContentByUrlInput = {
    url: string
    tags?: string[]
    title?: string
    description?: string
    html?: string
    includeHtml?: boolean
}

export type SaveContentByUrlOutput = {
    entity: ContentEntity
    tags: TagEntity[]
    isNew: boolean
    jobId?: string
}

export type SaveContentEntityInput = {
    data: Partial<ContentEntity> & {
        url?: string
        title?: string
        description?: string
        html?: string
    }
    tags?: string[]
    includeHtml?: boolean
    [key: string]: unknown
}

export type SaveContentEntityOutput = {
    entity: ContentEntity
    entities: ContentEntity[]
    tags?: TagEntity[]
    isNew: boolean
}

export type AddNoteTextSelectorElement = {
    type: 'text_selector'
    text: string
}

export type AddNoteMediaRangeElement = {
    type: 'media_range'
    start_time: number
    end_time: number
    text?: string
}

export type AddNoteParagraphElement = {
    type: 'paragraph'
    text: string
}

export type AddNoteReferenceElement = {
    type: 'reference'
    url?: string
    content_id?: string
}

export type AddNoteElement =
    | AddNoteTextSelectorElement
    | AddNoteMediaRangeElement
    | AddNoteParagraphElement
    | AddNoteReferenceElement

export type AddNoteToContentInput = {
    url?: string
    content_id?: string
    note: string | AddNoteElement[]
    waitForEnrichment?: boolean
    waitForIndexing?: boolean
}

export type AddNoteToContentOutput = SaveContentEntityOutput

export type SearchContentInput = {
    query?: string
    rewriteQuery?: boolean
    forceFullQueryProcessing?: boolean
    raw?: boolean
    responseMode?: 'full' | 'compact' | 'lightweight'
    enableRerank?: boolean
    rerankWindow?: number
    includeFields?: string[]
    excludeFields?: string[]
    tag?: string
    tag_ids?: string[]
    viewIds?: string[]
    tagMatchStrategy?: 'AND' | 'OR'
    dateFrom?: string
    dateTo?: string
    contentTypes?: MemexContentEntityType[]
    timeRange?: { start?: number; end?: number }
    sortBy?: 'date-asc' | 'date-desc'
    offset?: number
    limit?: number
    relevanceThreshold?: number
    includeNotes?:
        | boolean
        | {
              personal?: boolean
              social?: boolean
              excludePrivate?: boolean
          }
    twitterBotDashboardTid?: string
}

export type SearchContentMeta = {
    offset: number
    limit: number
    returnedCount: number
    rerankApplied: boolean
    usageMicrosCharged: number
    remainingUsageBalance: {
        usageBalancePaygMicros: number
        usageBalanceSubscriptionMicros: number
        total: number
    }
}

export type ResultReferences = {
    contentEntityIds: string[]
    tagIds: string[]
}

export type SearchContentLlmReadyMedia = {
    type: string
    imageDescription?: string
    transcriptChunks?: string[]
    assetUrls?: string[]
}

export type SearchContentLlmReadyReference = {
    contentEntityId: string
    type: string
    url: string
    createdAt: string | null
    title?: string
    text: string
    media?: SearchContentLlmReadyMedia[]
    references?: Record<string, SearchContentLlmReadyReference>
}

export type SearchContentLlmReadyNote = {
    type: 'annotation'
    url: string
    createdAt: string | null
    title?: string
    text: string
    media?: SearchContentLlmReadyMedia[]
    references?: Record<string, SearchContentLlmReadyReference>
}

export type SearchContentLlmReadyResult = SearchContentLlmReadyReference & {
    user_notes?: SearchContentLlmReadyNote[]
}

export type SearchContentLlmReadyOutput = {
    results: SearchContentLlmReadyResult[]
    meta: SearchContentMeta
    error?: string
    errorCode?: string
    upgradeOptions?: AvailablePlansOutput
}

export type SearchContentLightweightContext = {
    title?: string
    subtitle?: string
    authors?: string[]
    publisher?: string
    categories?: string[]
    description?: string
    summary?: string
    excerpt?: string
    author?: string
    authorHandle?: string
    channel?: string
    headline?: string
    quote?: string
    subreddit?: string
    narrators?: string[]
    sourcePlatform?: string
    mediaDescriptions?: string[]
}

export type SearchContentLightweightResult = {
    contentEntityId: string
    type: string
    /** Transport metadata; keep it outside model context by default. */
    url: string | null
    context: SearchContentLightweightContext
}

export type SearchContentLightweightOutput = {
    results: SearchContentLightweightResult[]
    meta: SearchContentMeta
    error?: string
    errorCode?: string
    upgradeOptions?: AvailablePlansOutput
}

export type SearchResultReferencedEntity = ContentEntity & {
    metadata: Record<string, unknown>
    references?: SearchResultReferencedEntity[]
}

export type SearchResultAnnotation = ContentEntity & {
    resolvedReferences: SearchResultReferencedEntity[]
    references?: SearchResultReferencedEntity[]
}

export type SearchResultEntity = ContentEntity & {
    annotations?: SearchResultAnnotation[]
    references?: SearchResultReferencedEntity[]
    searchChunkContext?: SearchChunkContext
    searchChunkMatches?: SearchChunkMatchContext[]
}

export type SearchChunkContextEntry = {
    id: string
    index: number
    type: string
    text: string
    metadata: JsonValue
}

export type SearchChunkContext = {
    matchedSourceContentId: string
    chunks: SearchChunkContextEntry[]
}

export type SearchChunkMatchContext = SearchChunkContext & {
    evidenceScore?: number
    contributionScore?: number
}

export type SearchContentRawOutput = {
    results: SearchResultEntity[]
    extraEntities: ContentEntity[]
    referencesByResultId: Record<string, ResultReferences>
    referencedEntities: ContentEntity[]
    referencedTags: TagEntity[]
    chunkContextsByResultId: Record<string, SearchChunkContext | undefined>
    chunkMatchContextsByResultId: Record<
        string,
        SearchChunkMatchContext[] | undefined
    >
    meta: SearchContentMeta
    error?: string
    errorCode?: string
    upgradeOptions?: AvailablePlansOutput
}

export type SearchContentOutput =
    | SearchContentRawOutput
    | SearchContentLlmReadyOutput
    | SearchContentLightweightOutput

export type MemexRequestOptions = {
    headers?: HeadersInit
    signal?: AbortSignal
    apiKey?: string
    bearerToken?: string
}

export type AgentCreateUserRequestOptions = Omit<
    MemexRequestOptions,
    'apiKey' | 'bearerToken'
> & {
    agentServiceToken: string
}
