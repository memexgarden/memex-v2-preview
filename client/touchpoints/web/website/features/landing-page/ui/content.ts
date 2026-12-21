import { FileTextIcon, GlobeIcon } from '@/features/icons'
import type { IconSource } from '@/features/icons/types'

export const LANDING_PAGE_SECTION_IDS = [
    'hero',
    'feature-save',
    'feature-annotate',
    'feature-summarize',
    'feature-search',
    'feature-integrate',
    'feature-auto-tag',
    'feature-share',
    'use-cases',
    'pricing',
    'footer',
] as const

export type LandingPageSectionId = (typeof LANDING_PAGE_SECTION_IDS)[number]

export const FEATURE_STEPS = [
    'Save',
    'Annotate',
    'Summarize',
    'Search',
    'Integrate',
    'AutoTag',
    'Share',
] as const

export type FeatureStep = (typeof FEATURE_STEPS)[number]

export const FEATURE_STEP_TO_SECTION_ID = {
    Save: 'feature-save',
    Annotate: 'feature-annotate',
    Summarize: 'feature-summarize',
    Search: 'feature-search',
    Share: 'feature-share',
    Integrate: 'feature-integrate',
    AutoTag: 'feature-auto-tag',
} as const satisfies Record<FeatureStep, LandingPageSectionId>

export const FEATURE_SECTION_IDS = FEATURE_STEPS.map(
    (step) => FEATURE_STEP_TO_SECTION_ID[step],
) as ReadonlyArray<LandingPageSectionId>

export const LANDING_PAGE_VISIBLE_SECTION_IDS = [
    'hero',
    'feature-save',
    'feature-annotate',
    'feature-summarize',
    'feature-integrate',
    'feature-auto-tag',
    'pricing',
    'footer',
] as ReadonlyArray<LandingPageSectionId>

// Edit this list to change the examples that rotate through the landing-page chat preview.
export const LANDING_PAGE_CHAT_PROMPTS = [
    'Draft a blog post on pros/cons of peptides using everything I saved this month.',
    'Extract the lessons from all TikTok/Insta/Youtube/Twitter reels I saved',
    'Find all companies and people working in longevity research across everything I saved',
    'Set up a morning brief for updates on topics I saved in the past week.',
    'Brainstorm content ideas from those funny reels I came across',
    'What was this post I saved a couple weeks ago about talking to customers',
] as const

// Edit this list to change the examples that rotate through the auto-tagging prompt preview.
export const LANDING_PAGE_AUTO_TAGGING_PROMPTS = [
    'Content about how to structure hooks',
    'Videos mentioning new AI model reviews',
    'News articles about our client company',
] as const

export const VISIBLE_FEATURE_STEPS = [
    'Save',
    'Annotate',
    'Summarize',
    'Integrate',
    'AutoTag',
] as ReadonlyArray<FeatureStep>

export const VISIBLE_FEATURE_SECTION_IDS = VISIBLE_FEATURE_STEPS.map(
    (step) => FEATURE_STEP_TO_SECTION_ID[step],
) as ReadonlyArray<LandingPageSectionId>

export const getFeatureStepForSectionId = (
    sectionId: LandingPageSectionId,
): FeatureStep | null =>
    FEATURE_STEPS.find(
        (step) => FEATURE_STEP_TO_SECTION_ID[step] === sectionId,
    ) ?? null

type AnnotatePreviewOption = {
    id: 'web' | 'youtube' | 'pdf'
    title: string
    icon: IconSource
    url: string
}

type SummarizePreviewOption = {
    id: 'web' | 'videos' | 'pdf' | 'ebooks' | 'podcasts'
    title: string
    icon:
        | 'wikipediaLogoWhite'
        | 'youtubeLogo'
        | 'adobePDF'
        | 'kindle'
        | 'spotifyLogo'
    url: string
    subline?: string
    isSoon?: boolean
}

export const ANNOTATE_PREVIEW_OPTIONS: ReadonlyArray<AnnotatePreviewOption> = [
    {
        id: 'web',
        title: 'Web Highlights',
        icon: GlobeIcon,
        url: 'research-notes.example.com/article',
    },
    {
        id: 'youtube',
        title: 'YouTube Notes',
        icon: 'youtubeLogo',
        url: 'youtube.com/watch?v=annotate-demo',
    },
    {
        id: 'pdf',
        title: 'PDF Annotations',
        icon: FileTextIcon,
        url: 'reports.example.com/field-notes.pdf',
    },
] as const

export const SUMMARIZE_PREVIEW_OPTIONS: ReadonlyArray<SummarizePreviewOption> =
    [
        {
            id: 'web',
            title: 'Websites',
            icon: 'wikipediaLogoWhite',
            url: 'research-notes.example.com/article',
        },
        {
            id: 'videos',
            title: 'Videos',
            icon: 'youtubeLogo',
            url: 'youtube.com/watch?v=annotate-demo',
        },
        {
            id: 'pdf',
            title: 'PDFs',
            icon: 'adobePDF',
            url: 'reports.example.com/field-notes.pdf',
        },
        {
            id: 'ebooks',
            title: 'Ebooks',
            icon: 'kindle',
            url: 'books.example.com/research-collection',
            subline: '(soon)',
            isSoon: true,
        },
        {
            id: 'podcasts',
            title: 'Podcasts',
            icon: 'spotifyLogo',
            url: 'open.spotify.com/show/example',
            subline: '(soon)',
            isSoon: true,
        },
    ] as const

export type AnnotatePreviewMode =
    (typeof ANNOTATE_PREVIEW_OPTIONS)[number]['id']
export type SummarizePreviewMode =
    (typeof SUMMARIZE_PREVIEW_OPTIONS)[number]['id']
