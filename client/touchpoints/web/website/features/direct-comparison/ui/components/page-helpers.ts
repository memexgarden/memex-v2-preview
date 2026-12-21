import type {
    DirectComparisonContentIcon,
    DirectComparisonPageConfig,
} from '../../types'
import {
    BookmarkIcon,
    BookOpenIcon,
    GlobeIcon,
    HighlighterIcon,
    ImageIcon,
    RssIcon,
    type AppIcon,
} from '@/features/icons'

export const DIRECT_COMPARISON_CONTENT_ICONS: Record<
    DirectComparisonContentIcon,
    AppIcon
> = {
    bookmark: BookmarkIcon,
    ebook: BookOpenIcon,
    globe: GlobeIcon,
    highlight: HighlighterIcon,
    imageIcon: ImageIcon,
    rss: RssIcon,
}

export const isDirectComparisonContentIcon = (
    icon: string,
): icon is DirectComparisonContentIcon =>
    Object.hasOwn(DIRECT_COMPARISON_CONTENT_ICONS, icon)

export type ChapterNavigationItem = {
    id: string
    title: string
}

export const createAnchorId = (
    title: string | undefined,
    index: number,
): string => {
    const slug = (title ?? '')
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
    return `${slug || 'section'}-${index + 1}`
}

export const getChapterNavigationItems = (
    config: DirectComparisonPageConfig,
): ChapterNavigationItem[] => [
    ...config.sections
        .map((section, index) => ({
            id: createAnchorId(section.title, index),
            title: section.title ?? '',
        }))
        .filter((item) => item.title.trim().length > 0),
    ...(config.faq
        ? [
              {
                  id: 'faq',
                  title: config.faq.title,
              },
          ]
        : []),
    {
        id: 'get-started',
        title: `Get started with ${config.products.memex.name} and/or ${config.products.competitor.name}`,
    },
]

export const normalizeComparisonValueToSupportValue = (
    value: string,
): boolean | string => {
    const normalized = value.trim().toLowerCase()
    if (normalized === 'yes' || normalized === 'y') {
        return true
    }
    if (normalized === 'no' || normalized === 'n') {
        return false
    }
    return value
}
