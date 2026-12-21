import type { IconKeys } from '@/features/icons/types'
import type { ThemeColorToken } from '@/features/ui-theme/types'

/** Interface icons that the comparison content names by key. */
export type DirectComparisonContentIcon =
    | 'bookmark'
    | 'ebook'
    | 'globe'
    | 'highlight'
    | 'imageIcon'
    | 'rss'
export interface DirectComparisonPagesData {
    pages: DirectComparisonPageConfig[]
}
export interface DirectComparisonPageConfig {
    slug: string
    title: string
    description: string
    ogImage?: string
    ogImageAlt?: string
    ogImageWidth?: number
    ogImageHeight?: number
    ogImageType?: string
    lastReviewed: string
    updatedAt?: string
    disclosure: string
    products: {
        memex: DirectComparisonProduct
        competitor: DirectComparisonProduct
    }
    hero: DirectComparisonHero
    sections: DirectComparisonSection[]
    finalCta?: DirectComparisonCallToAction
    faq?: DirectComparisonFAQSection
}
export interface DirectComparisonProduct {
    name: string
    url?: string
    logoIcon?: IconKeys
    logoColor?: ThemeColorToken
    logoSize?: string
    useOriginalLogoIcon?: boolean
}
export interface DirectComparisonHero {
    eyebrow?: string
    title: string
    subtitle: string
    author?: string
    authorImage?: string
    authorImageSrcSet?: string
    authorImageSizes?: string
    publishedDate?: string
    image?: DirectComparisonImage
}
export interface DirectComparisonImage {
    src: string
    srcSet?: string
    sizes?: string
    alt: string
    width: number
    height: number
    caption?: string
    priority?: boolean
    sources?: {
        srcSet: string
        media?: string
        type?: string
    }[]
}
export interface DirectComparisonCallToAction {
    title: string
    description: string
    actions?: DirectComparisonCallToActionButton[]
}
export interface DirectComparisonCallToActionButton {
    label: string
    href: string
    product: 'memex' | 'competitor'
    iconSize?: string
}
export type DirectComparisonSection =
    | DirectComparisonTextBlockSection
    | DirectComparisonQuickVerdictSection
    | DirectComparisonEvidenceGallerySection
    | DirectComparisonScreenshotCompareSection
    | DirectComparisonYouTubeEvidenceSection
    | DirectComparisonFeatureMatrixSection
    | DirectComparisonSupportedContentTypesSection
    | DirectComparisonToolComparisonListSection
    | DirectComparisonMediaFeatureComparisonSection
    | DirectComparisonProsConsSection
    | DirectComparisonWorkflowTeardownSection
    | DirectComparisonDecisionQaSection
    | DirectComparisonFinalVerdictSection
export interface DirectComparisonTextBlockSection {
    type: 'textBlock'
    title: string
    body: string[]
}
export interface DirectComparisonQuickVerdictSection {
    type: 'quickVerdict'
    title: string
    memexReasons: string[]
    competitorReasons: string[]
}
export interface DirectComparisonEvidenceGallerySection {
    type: 'evidenceGallery'
    title: string
    description?: string
    images: DirectComparisonImage[]
}
export interface DirectComparisonScreenshotCompareSection {
    type: 'screenshotCompare'
    title: string
    description?: string
    leftLabel: string
    leftImage: DirectComparisonImage
    rightLabel: string
    rightImage: DirectComparisonImage
}
export interface DirectComparisonYouTubeEvidenceSection {
    type: 'youtubeEvidence'
    title: string
    description?: string
    youtubeVideoId: string
    videoTitle: string
    videoDescription: string
    thumbnailUrl: string
    uploadDate: string
    transcript?: string
    summary?: string
}
export interface DirectComparisonFeatureMatrixSection {
    type: 'featureMatrix'
    title: string
    caption?: string
    groups: {
        title?: string
        rows: {
            feature: string
            memex: string
            competitor: string
            notes?: string
        }[]
    }[]
}
export interface DirectComparisonSupportedContentTypesSection {
    type: 'supportedContentTypes'
    title: string
    items: {
        label: string
        icon?: IconKeys | DirectComparisonContentIcon
        useOriginalIcon?: boolean
        memex: boolean | string
        competitor: boolean | string
        notes?: string
    }[]
}
export interface DirectComparisonToolComparisonListSection {
    type: 'toolComparisonList'
    title: string
    memex: {
        title: string
        items: string[]
    }
    competitor: {
        title: string
        items: string[]
    }
}
export interface DirectComparisonMediaFeatureComparisonSection {
    type: 'mediaFeatureComparison'
    title: string
    description?: string
    items: DirectComparisonMediaFeatureComparisonItem[]
}
export interface DirectComparisonMediaFeatureComparisonItem {
    title: string
    memex: DirectComparisonFeatureComparisonEntry
    competitor: DirectComparisonFeatureComparisonEntry
}
export interface DirectComparisonFeatureComparisonEntry {
    text: string
    images: DirectComparisonImage[]
}
export type DirectComparisonMedia =
    | {
          type: 'image'
          image: DirectComparisonImage
      }
    | {
          type: 'youtube'
          youtubeVideoId: string
          videoTitle: string
          thumbnailUrl?: string
      }
export interface DirectComparisonProsConsSection {
    type: 'prosCons'
    title: string
    memex: DirectComparisonProsConsList
    competitor: DirectComparisonProsConsList
}
export interface DirectComparisonProsConsList {
    title: string
    pros: string[]
    cons: string[]
}
export interface DirectComparisonWorkflowTeardownSection {
    type: 'workflowTeardown'
    title: string
    description?: string
    steps: {
        title: string
        observation: string
        memex: string
        competitor: string
    }[]
}
export interface DirectComparisonDecisionQaSection {
    type: 'decisionQa'
    title: string
    questions: {
        question: string
        answer: string
    }[]
}
export interface DirectComparisonFinalVerdictSection {
    type: 'finalVerdict'
    title: string
    body: string
    recommendationBullets: string[]
}
export interface DirectComparisonFAQSection {
    title: string
    items: {
        question: string
        answer: string
    }[]
}
