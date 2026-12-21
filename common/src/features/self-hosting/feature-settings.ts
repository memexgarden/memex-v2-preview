import type { MemexServicesCredentialKind } from '../memex-services/contracts'

export type InstanceSignInProvider = 'google' | 'github' | 'twitter'

// The secrets stay on the server: it reports only that they are saved.
export type InstanceFeatureSettings = {
    editable: boolean
    /** When the server process started; a restart changes it. */
    startedAt: number
    openRouter: { configured: boolean; restartRequired: boolean }
    /** Works without a restart and without editable settings. */
    memexServices: { connected: boolean }
    signIn: {
        clientIds: Partial<Record<InstanceSignInProvider, string>>
        restartRequired: boolean
    }
}

/** The memex.garden account that pays for this instance; no balance means not connected. */
export type InstanceMemexServices = {
    balanceMicros: number | null
    kind: MemexServicesCredentialKind | null
}

/** The saved content that AI search cannot find yet, because it has no embeddings. */
export type InstanceSearchBackfill = {
    unindexedItems: number
    /** PDFs left out of the count, because reading their pages needs an OpenRouter key or Memex credits. */
    pdfsWithoutKey: number
}

/** Empty values remove the key or the provider. */
export type InstanceFeatureUpdate =
    | { setting: 'openRouter'; apiKey: string }
    | {
          setting: 'signInProvider'
          provider: InstanceSignInProvider
          clientId: string
          clientSecret: string
      }
