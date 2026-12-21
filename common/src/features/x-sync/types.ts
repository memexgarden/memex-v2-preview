export const X_SYNC_OAUTH_SCOPES = [
    'tweet.read',
    'users.read',
    'like.read',
    'bookmark.read',
    'offline.access',
].join(' ')

export const X_SYNC_IMPORT_FEEDS = [
    'bookmark',
    'like',
    'post',
    'following',
    'follower',
] as const
export type XSyncImportFeed = (typeof X_SYNC_IMPORT_FEEDS)[number]

export const X_SYNC_BOOKMARK_IMPORT_LIMIT = 800

export type XSyncAuthMode = 'memex' | 'own_keys'
export type XSyncInteraction = 'like' | 'bookmark' | 'retweet'

export type XSyncImportFeedStatus =
    | 'queued'
    | 'running'
    | 'completed'
    | 'failed'

export interface XSyncImportFeedState {
    status: XSyncImportFeedStatus
    paginationToken?: string
    processedCount: number
    errorMessage?: string
}

export type XSyncImportState = Partial<
    Record<XSyncImportFeed, XSyncImportFeedState>
>

export interface XSyncStatus {
    connected: boolean
    authMode: XSyncAuthMode | null
    xUsername: string | null
    status: 'connected' | 'syncing' | 'failed' | null
    pausedAt: string | null
    lastSuccessAt: string | null
    lastErrorMessage: string | null
    importState: XSyncImportState
    canImport: boolean
}

export interface XSyncImportEstimateItem {
    feed: XSyncImportFeed
    count: number
    isUpperLimit: boolean
    xCostUsd: number
    memexCredits: number
}

export interface XSyncImportEstimate {
    items: XSyncImportEstimateItem[]
}

export type ManageXSyncInput =
    | { action: 'status' }
    | {
          action: 'connect'
          providerToken: string
          providerRefreshToken: string
      }
    | { action: 'connect-own-keys' }
    | { action: 'disconnect' }
    | { action: 'activity' }
    | { action: 'interaction'; interaction: XSyncInteraction }
    | { action: 'settings-changed' }
    | { action: 'get-import-estimate' }
    | { action: 'start-import'; feeds: XSyncImportFeed[] }

export interface ManageXSyncOutput {
    status: XSyncStatus
    estimate?: XSyncImportEstimate
    savedItemCount?: number
}

export interface SweepXSyncInput {
    batchSize?: number
}

export interface SweepXSyncOutput {
    processedUserCount: number
    failedUserCount: number
    pausedUserCount: number
    savedItemCount: number
}

export interface RunXSyncImportStepOutput {
    claimed: boolean
    processedCount: number
}
