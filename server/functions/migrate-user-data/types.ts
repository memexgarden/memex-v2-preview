/// <reference lib="deno.ns" />

export type MigrateInput = {
    action?: 'start' | 'status' | 'process'
    dryRun?: boolean
    legacyFirebaseUid?: string
    targetContentEntityId?: string
    maxDocsPerStep?: number
    mode?: 'full' | 'delta'
    reuseCompleted?: boolean
    cutoffAt?: string
    since?: string
    skipIndexing?: boolean
    skipEmbeddings?: boolean
    source?: MigrationSourceKind
    sourceOverride?: MigrationSourceOverride
}

export type MigrationSourceKind =
    | 'firebase-production'
    | 'local-source-override'

export type FirestoreDoc = {
    id: string
    path: string
    data: Record<string, unknown>
    createTime?: string
    updateTime?: string
}

export type FirestoreUserData = {
    userDoc: FirestoreDoc | null
    entitlementsDoc: FirestoreDoc | null
    contentEntities: Array<FirestoreDoc & { embeddings: FirestoreDoc[] }>
    sharedDataYoutubeTranscriptLanguageDocs: FirestoreDoc[]
    contentSourceEntities: FirestoreDoc[]
    tags: FirestoreDoc[]
    tagFolders: Array<FirestoreDoc & { folderMembers: FirestoreDoc[] }>
    aiChatThreads: Array<FirestoreDoc & { messages: FirestoreDoc[] }>
    promptTemplates: FirestoreDoc[]
    unknownCollections: string[]
}

export type SourceOverrideDoc = {
    id: string
    data: Record<string, unknown>
    createTime?: string
    updateTime?: string
}

export type MigrationSourceOverride = {
    userDoc?: Omit<SourceOverrideDoc, 'id'> & { id?: string }
    entitlementsDoc?: Omit<SourceOverrideDoc, 'id'> & { id?: string }
    contentEntities?: Array<
        SourceOverrideDoc & { embeddings?: SourceOverrideDoc[] }
    >
    sharedDataYoutubeTranscriptLanguageDocs?: Array<
        SourceOverrideDoc & { youtubeId: string; language?: string }
    >
    contentSourceEntities?: SourceOverrideDoc[]
    tags?: SourceOverrideDoc[]
    tagFolders?: Array<
        SourceOverrideDoc & { folderMembers?: SourceOverrideDoc[] }
    >
    aiChatThreads?: Array<
        SourceOverrideDoc & { messages?: SourceOverrideDoc[] }
    >
    promptTemplates?: SourceOverrideDoc[]
    unknownCollections?: string[]
}

export type MigrationWarning = {
    code: string
    message: string
    details?: Record<string, unknown>
}

export type MigrationExecutionState = {
    status: 'idle' | 'running'
    lockExpiresAt?: string
    lastStartedAt?: string
    lastFinishedAt?: string
}

export type MigrationSummary = {
    dryRun: boolean
    userId: string
    legacyFirebaseUid: string
    firestoreCounts: Record<string, number>
    migratedCounts: Record<string, number>
    warnings: MigrationWarning[]
}

export type MigrationPhase =
    | 'profile'
    | 'tags'
    | 'folders'
    | 'assets'
    | 'content'
    | 'threads'
    | 'prompts'
    | 'relations'
    | 'entitlements'
    | 'recreateAnnotationText'
    | 'indexing'
    | 'complete'

export type MigrationState = {
    version: 1
    status: 'not_started' | 'running' | 'complete' | 'failed'
    phase: MigrationPhase
    legacyFirebaseUid: string
    source: MigrationSourceKind
    targetContentEntityId?: string
    dryRun: boolean
    skipIndexing?: boolean
    skipEmbeddings?: boolean
    mode?: 'full' | 'delta'
    cutoffAt?: string
    since?: string
    startedAt: string
    updatedAt: string
    completedAt?: string
    error?: string
    cursors?: {
        tags?: string | null
        folders?: string | null
        content?: string | null
        contentImage?: string | null
        contentNonAnnotation?: string | null
        contentAnnotation?: string | null
        contentPass?: 'image' | 'non-annotation-non-image' | 'annotation'
        threads?: string | null
        prompts?: string | null
        relationContent?: string | null
        relationThreads?: string | null
        assets?: string | null
        remap?: string | null
        recreateAnnotationText?: string | null
        indexing?: string | null
    }
    migratedCounts: Record<string, number>
    firestoreCounts: Record<string, number>
    warnings: MigrationWarning[]
}

export type MigrationProgressResponse = {
    action: 'start' | 'status' | 'process'
    userId: string
    state: MigrationState
    execution: MigrationExecutionState
    completed: boolean
    nextSuggestedAction: 'process' | 'none'
}

export type ServiceAccount = {
    projectId: string
    clientEmail: string
    privateKey: string
}
