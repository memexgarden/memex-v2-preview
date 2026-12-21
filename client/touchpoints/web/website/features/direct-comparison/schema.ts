import type {
    DirectComparisonPageConfig,
    DirectComparisonSection,
    DirectComparisonFeatureMatrixSection,
    DirectComparisonSupportedContentTypesSection,
    DirectComparisonWorkflowTeardownSection,
    DirectComparisonMediaFeatureComparisonSection,
    DirectComparisonYouTubeEvidenceSection,
    DirectComparisonFAQSection,
} from './types'
import { createBreadcrumbSchema } from '../../utils/seo-schemas'
import { getWebsiteUrl } from '../../site-config'
const getComparisonPath = (slug: string) => `/compare/${slug}`
const toAbsoluteUrl = (url: string) =>
    url.startsWith('https://') || url.startsWith('http://')
        ? url
        : getWebsiteUrl(url)
const getVideoEmbedUrl = (youtubeVideoId: string) =>
    `https://www.youtube.com/embed/${youtubeVideoId}`
const isYouTubeEvidenceSection = (
    section: DirectComparisonSection,
): section is DirectComparisonYouTubeEvidenceSection =>
    section.type === 'youtubeEvidence'
const isMediaFeatureComparisonSection = (
    section: DirectComparisonSection,
): section is DirectComparisonMediaFeatureComparisonSection =>
    section.type === 'mediaFeatureComparison'
const isFeatureMatrixSection = (
    section: DirectComparisonSection,
): section is DirectComparisonFeatureMatrixSection =>
    section.type === 'featureMatrix'
const isSupportedContentTypesSection = (
    section: DirectComparisonSection,
): section is DirectComparisonSupportedContentTypesSection =>
    section.type === 'supportedContentTypes'
const isWorkflowTeardownSection = (
    section: DirectComparisonSection,
): section is DirectComparisonWorkflowTeardownSection =>
    section.type === 'workflowTeardown'
const createVideoObjectSchema = (
    section: DirectComparisonYouTubeEvidenceSection,
) => ({
    '@context': 'https://schema.org',
    '@type': 'VideoObject',
    name: section.videoTitle,
    description: section.videoDescription,
    thumbnailUrl: [toAbsoluteUrl(section.thumbnailUrl)],
    uploadDate: section.uploadDate,
    embedUrl: getVideoEmbedUrl(section.youtubeVideoId),
    ...(section.transcript
        ? {
              transcript: section.transcript,
          }
        : {}),
})
const createFaqSchema = (
    faqSection: DirectComparisonFAQSection,
    pageUrl: string,
) => ({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqSection.items.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: {
            '@type': 'Answer',
            text: item.answer,
        },
    })),
    mainEntityOfPage: pageUrl,
})
const createDirectFeatureComparisonSchema = (
    section: DirectComparisonMediaFeatureComparisonSection,
    memexName: string,
    competitorName: string,
) => ({
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: section.title,
    itemListElement: section.items.map((item, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: item.title,
        item: {
            '@type': 'CreativeWork',
            name: `${item.title} comparison`,
            description: `${memexName}: ${item.memex.text} ${competitorName}: ${item.competitor.text}`,
            image: [
                ...item.memex.images.map((image) => toAbsoluteUrl(image.src)),
                ...item.competitor.images.map((image) =>
                    toAbsoluteUrl(image.src),
                ),
            ],
        },
    })),
})
const createFeatureMatrixSchema = (
    section: DirectComparisonFeatureMatrixSection,
) => ({
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: section.title,
    itemListElement: section.groups.flatMap((group) =>
        group.rows.map((row, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: group.title ? `${group.title}: ${row.feature}` : row.feature,
            item: {
                '@type': 'CreativeWork',
                name: row.feature,
                additionalProperty: [
                    {
                        '@type': 'PropertyValue',
                        name: 'Memex',
                        value: row.memex,
                    },
                    {
                        '@type': 'PropertyValue',
                        name: 'Readwise Reader',
                        value: row.competitor,
                    },
                    ...(row.notes
                        ? [
                              {
                                  '@type': 'PropertyValue',
                                  name: 'Notes',
                                  value: row.notes,
                              },
                          ]
                        : []),
                ],
            },
        })),
    ),
})
const createSupportedContentTypesSchema = (
    section: DirectComparisonSupportedContentTypesSection,
) => ({
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: section.title,
    itemListElement: section.items.map((item, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: item.label,
        item: {
            '@type': 'CreativeWork',
            name: item.label,
            additionalProperty: [
                {
                    '@type': 'PropertyValue',
                    name: 'Memex',
                    value:
                        typeof item.memex === 'string'
                            ? item.memex
                            : item.memex
                              ? 'Supported'
                              : 'Not supported',
                },
                {
                    '@type': 'PropertyValue',
                    name: 'Readwise Reader',
                    value:
                        typeof item.competitor === 'string'
                            ? item.competitor
                            : item.competitor
                              ? 'Supported'
                              : 'Not supported',
                },
                ...(item.notes
                    ? [
                          {
                              '@type': 'PropertyValue',
                              name: 'Notes',
                              value: item.notes,
                          },
                      ]
                    : []),
            ],
        },
    })),
})
const createWorkflowTeardownSchema = (
    section: DirectComparisonWorkflowTeardownSection,
    memexName: string,
    competitorName: string,
) => ({
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: section.title,
    description: section.description,
    step: section.steps.map((step, index) => ({
        '@type': 'HowToStep',
        position: String(index + 1),
        name: step.title,
        text: `${step.observation} ${memexName}: ${step.memex} ${competitorName}: ${step.competitor}`,
    })),
})
export const createDirectComparisonStructuredData = (
    config: DirectComparisonPageConfig,
) => {
    const path = getComparisonPath(config.slug)
    const pageUrl = getWebsiteUrl(path)
    const publishedDate = config.hero.publishedDate ?? config.lastReviewed
    const modifiedDate = config.updatedAt ?? config.lastReviewed
    const sections = config.sections
        .map((section) => section.title)
        .filter((title): title is string => Boolean(title))
    const articleImage = config.hero.image
        ? {
              '@type': 'ImageObject',
              url: toAbsoluteUrl(config.hero.image.src),
              contentUrl: toAbsoluteUrl(config.hero.image.src),
              caption: config.hero.image.alt,
              width: config.hero.image.width,
              height: config.hero.image.height,
          }
        : config.ogImage
          ? toAbsoluteUrl(config.ogImage)
          : undefined
    const videoSchemas = config.sections
        .filter(isYouTubeEvidenceSection)
        .map(createVideoObjectSchema)
    const faqSchema = config.faq ? [createFaqSchema(config.faq, pageUrl)] : []
    const featureComparisonSchemas = config.sections
        .filter(isMediaFeatureComparisonSection)
        .map((section) =>
            createDirectFeatureComparisonSchema(
                section,
                config.products.memex.name,
                config.products.competitor.name,
            ),
        )
    const featureMatrixSchemas = config.sections
        .filter(isFeatureMatrixSection)
        .map(createFeatureMatrixSchema)
    const supportedContentTypesSchemas = config.sections
        .filter(isSupportedContentTypesSection)
        .map(createSupportedContentTypesSchema)
    const workflowSchemas = config.sections
        .filter(isWorkflowTeardownSection)
        .map((section) =>
            createWorkflowTeardownSchema(
                section,
                config.products.memex.name,
                config.products.competitor.name,
            ),
        )
    return [
        {
            '@context': 'https://schema.org',
            '@type': 'Article',
            headline: config.title,
            description: config.description,
            url: pageUrl,
            dateModified: modifiedDate,
            datePublished: publishedDate,
            mainEntityOfPage: pageUrl,
            about: [
                config.products.memex.name,
                config.products.competitor.name,
            ],
            articleSection: sections,
            ...(articleImage
                ? {
                      image: articleImage,
                  }
                : {}),
            publisher: {
                '@type': 'Organization',
                name: 'Memex',
                url: getWebsiteUrl(),
                logo: {
                    '@type': 'ImageObject',
                    url: getWebsiteUrl('/public/files/icons/logo-128.webp'),
                    width: 128,
                    height: 128,
                },
            },
            ...(config.hero.author
                ? {
                      author: {
                          '@type': 'Person',
                          name: config.hero.author,
                          ...(config.hero.authorImage
                              ? {
                                    image: toAbsoluteUrl(
                                        config.hero.authorImage,
                                    ),
                                }
                              : {}),
                      },
                  }
                : {}),
        },
        createBreadcrumbSchema([
            {
                name: 'Home',
                path: '/',
            },
            {
                name: 'Comparisons',
                path: '/compare',
            },
            {
                name: config.title,
                path,
            },
        ]),
        ...featureComparisonSchemas,
        ...featureMatrixSchemas,
        ...supportedContentTypesSchemas,
        ...workflowSchemas,
        ...faqSchema,
        ...videoSchemas,
    ]
}
export const getDirectComparisonCanonicalUrl = (slug: string) =>
    getWebsiteUrl(getComparisonPath(slug))
