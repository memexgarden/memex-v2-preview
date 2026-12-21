export interface ComparisonTool {
    id: string
    userFriendliness: number
    ratings: {
        source: string
        rating: string
    }[]
    locales: {
        en: ComparisonToolLocale
        de?: ComparisonToolLocale
        [key: string]: ComparisonToolLocale | undefined
    }
}
export interface ComparisonToolLocale {
    title: string
    description?: string
    image?: string
    features: string[]
    targetGroup: string
    advantages: string[]
    disadvantages: string[]
    pricing: string
}
export interface ComparisonPageConfig {
    slug: string
    type: 'alternatives' | 'comparison' | 'top'
    title: string
    description: string
    ogImage?: string
    badgeText: string
    heroTitle: {
        prefix?: string
        highlight: string
        suffix?: string
    }
    heroSubtitle: string
    introParagraphs: string[]
    alternativeIds: string[]
    ctaTitle?: string
    ctaSubtitle?: string
    comparisonTable?: {
        feature: string
        memex: string
        other: string
    }[]
    whoIsItFor?: {
        title: string
        description: string
        tag: string
        icon: string
        highlight?: boolean
        color: string
    }[]
    supportedContent?: {
        label: string
        icon: string
        description: string
    }[]
}
