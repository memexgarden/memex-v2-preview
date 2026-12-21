import { Card, CardPanel } from '@/features/core/ui/coss/card'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { ComponentProps, FC, ReactNode } from 'react'
import Icon from '@/features/icons/icon'
import { SourceIcon } from '@/features/icons/source-icon'
import type { IconSource } from '@/features/icons/types'
import { ToolPageConfig, SupportedLanguage } from '../../types'
import { SEOMeta } from '../../../page-head/ui/seo'
import {
    createBreadcrumbSchema,
    createFAQPageSchema,
    createWebApplicationSchema,
} from '../../../../utils/seo-schemas'
import { BlogSection } from './blog-section'
import { PdfToolUrlForm } from './pdf-tool-landing'
import {
    getCanonicalWebsiteUrl,
    SHARED_OG_IMAGE_URLS,
} from '../../../../site-config'
import { CameraIcon, FileTextIcon, GlobeIcon } from '@/features/icons'

interface Props {
    config: ToolPageConfig
    lang: SupportedLanguage
    children: ReactNode
}
export const ToolLayout: FC<Props> = ({ config, lang, children }) => {
    const title = config.title[lang] || config.title.en || ''
    const description = config.description[lang] || config.description.en || ''
    const seoTitle = config.seoTitle?.[lang] || config.seoTitle?.en || title
    const seoDescription =
        config.seoDescription?.[lang] ||
        config.seoDescription?.en ||
        description
    const canonicalPath = `/tools/${config.slug}/`
    const canonicalUrl = getCanonicalWebsiteUrl(canonicalPath)
    const modifiedDate = config.updatedAt
    const resolvedOgImage =
        config.ogImage && !config.ogImage.includes('/img/')
            ? config.ogImage
            : SHARED_OG_IMAGE_URLS.tools
    const faqItems =
        config.faqs
            ?.map((item) => ({
                question: item.question[lang] || item.question.en || '',
                answer: item.answer[lang] || item.answer.en || '',
            }))
            .filter(
                (item) => item.question.length > 0 && item.answer.length > 0,
            ) ?? []
    const structuredData = [
        createBreadcrumbSchema([
            {
                name: 'Home',
                path: '/',
            },
            {
                name: 'Free Tools',
                path: '/tools/',
            },
            {
                name: title,
                path: canonicalPath,
            },
        ]),
        createWebApplicationSchema({
            name: title,
            description: seoDescription,
            path: canonicalPath,
            dateModified: modifiedDate,
        }),
        ...(faqItems.length > 0 ? [createFAQPageSchema(faqItems)] : []),
    ]
    const shouldShowWebsiteHeaderBackdrop =
        config.slug === 'website-annotate-export'
    const shouldShowYouTubeLogo =
        config.toolType === 'youtube' || config.toolType === 'youtube-rss'
    const isPdfToolPage = config.slug === 'pdf-annotate-export'
    return (
        <div className="min-h-screen bg-background">
            <SEOMeta
                title={seoTitle}
                description={seoDescription}
                canonicalUrl={canonicalUrl}
                ogImage={resolvedOgImage}
                modifiedDate={modifiedDate}
                structuredData={structuredData}
            />

            <section className="relative overflow-hidden px-4 sm:px-8">
                {shouldShowWebsiteHeaderBackdrop ? (
                    <WebsiteHeaderIconBackdrop aria-hidden="true" />
                ) : null}
                <div
                    className={cn(
                        'relative z-1 mx-auto mt-40 mb-20 flex flex-col items-center gap-8 text-center',
                        isPdfToolPage
                            ? 'max-w-280 md:flex-row md:text-start'
                            : 'max-w-250',
                    )}
                >
                    <div
                        className={cn(
                            'flex min-w-0 flex-col items-center gap-8',
                            isPdfToolPage && 'md:flex-1 md:items-start',
                        )}
                    >
                        {shouldShowYouTubeLogo ? (
                            <div
                                aria-hidden="true"
                                className="-mb-2 inline-flex size-18 items-center justify-center"
                            >
                                <Icon
                                    icon="youtubeLogo"
                                    size={58}
                                    originalImage
                                />
                            </div>
                        ) : null}
                        <h1 className="font-heading text-4xl font-semibold text-balance text-foreground sm:text-6xl">
                            {title}
                        </h1>
                        <p className="max-w-175 text-xl leading-relaxed text-pretty text-muted-foreground">
                            {description}
                        </p>
                        {isPdfToolPage ? <PdfToolUrlForm /> : null}
                    </div>
                    <div
                        className={cn(
                            'w-full',
                            isPdfToolPage ? 'md:w-105 md:shrink-0' : 'mt-10',
                        )}
                    >
                        {children}
                    </div>
                </div>
            </section>

            <section className="px-4 sm:px-8">
                <div className="mx-auto my-20 flex max-w-285 flex-col wrap-anywhere">
                    <BlogSection content={config.blogContent} lang={lang} />
                    {faqItems.length > 0 && (
                        <section className="mt-16">
                            <h2 className="mb-8 font-heading text-3xl font-semibold text-foreground">
                                Frequently asked questions
                            </h2>
                            <div className="grid gap-4">
                                {faqItems.map((item) => (
                                    <Card
                                        key={item.question}
                                        render={<article />}
                                    >
                                        <CardPanel>
                                            <h3 className="font-heading text-xl font-semibold text-foreground">
                                                {item.question}
                                            </h3>
                                            <p className="mt-3 leading-7 text-muted-foreground">
                                                {item.answer}
                                            </p>
                                        </CardPanel>
                                    </Card>
                                ))}
                            </div>
                        </section>
                    )}
                </div>
            </section>
        </div>
    )
}

const WEBSITE_HEADER_ICON_ROWS: IconSource[][] = [
    [
        'wikipediaLogoWhite',
        'reddit',
        'youtubeLogo',
        'linkedin',
        'tiktokLogo',
        CameraIcon,
        'spotifyLogo',
    ],
    [
        'adobePDF',
        'substackLogo',
        'facebook',
        GlobeIcon,
        FileTextIcon,
        'wikipediaLogoWhite',
        'youtubeLogo',
    ],
    [
        'spotifyLogo',
        'reddit',
        'linkedin',
        'adobePDF',
        'substackLogo',
        CameraIcon,
        'facebook',
    ],
]
const WebsiteHeaderIconBackdrop: FC<ComponentProps<'div'>> = ({
    className,
    ...props
}) => (
    <div
        {...props}
        className={cn(
            'pointer-events-none absolute inset-0 z-0 flex flex-col justify-center gap-6 pt-8 pb-6 opacity-15 blur-xs md:gap-8',
            className,
        )}
    >
        {WEBSITE_HEADER_ICON_ROWS.map((row, rowIndex) => (
            <div
                key={rowIndex}
                className={cn(
                    'flex min-w-190 items-center justify-center gap-8 sm:min-w-230 md:gap-8',
                    rowIndex % 2 === 1
                        ? 'translate-x-8 sm:translate-x-14'
                        : '-translate-x-30 sm:-translate-x-6',
                )}
            >
                {row.map((iconKey, iconIndex) => (
                    <span
                        key={`${iconKey}-${iconIndex}`}
                        className="inline-flex size-15.5 items-center justify-center md:mx-4"
                    >
                        <SourceIcon icon={iconKey} size={46} originalImage />
                    </span>
                ))}
            </div>
        ))}
    </div>
)
