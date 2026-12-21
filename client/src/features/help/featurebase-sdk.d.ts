declare global {
    interface Window {
        Featurebase?: {
            (command: string, config?: FeaturebaseConfig): void
            q?: Array<[string, FeaturebaseConfig?]>
        }
    }
}

export interface FeaturebaseConfig {
    appId?: string
    email?: string
    userId?: string
    created_at?: string
    theme?: 'light' | 'dark'
    language?: string
    hideDefaultLauncher?: boolean
    featurebaseJwt?: string
    subscribedToChangelog?: boolean
    alignment?: 'left' | 'right'
    horizontalPadding?: number
    verticalPadding?: number
    [key: string]: any
}

export {}
