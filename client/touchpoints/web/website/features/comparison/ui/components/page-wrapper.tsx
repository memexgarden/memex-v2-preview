import { Button } from '@/features/core/ui/coss/button'
import type { FC } from 'react'
import { ComparisonTool, ComparisonPageConfig } from '../../types'
import {
    Table,
    TableHead,
    TableHeader,
    TableBody,
    TableRow,
    TableCell,
} from '@/features/core/ui/coss/table'
import { Badge } from '@/features/core/ui/coss/badge'
import { Card } from '@/features/core/ui/coss/card'
import { CardDescription } from '@/features/core/ui/coss/card'
import { CardPanel, CardTitle } from '@/features/core/ui/coss/card'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { SEOMeta } from '../../../page-head/ui/seo'
import { createBreadcrumbSchema } from '../../../../utils/seo-schemas'
import { ToolComparisonBlock } from './tool-block'
import Icon from '@/features/icons/icon'
import { IconKeys } from '@/features/icons/types'
import { getWebsiteDownloadInfo } from '@/features/onboarding'
import { getWebsiteUrl, SHARED_OG_IMAGE_URLS } from '../../../../site-config'
interface Props {
    config: ComparisonPageConfig
    alternatives: ComparisonTool[]
    lang: 'en' | 'de'
}
const createSchemaMarkup = ({
    alternatives,
    lang,
    slug,
    pageTitle,
}: {
    alternatives: ComparisonTool[]
    lang: 'en' | 'de'
    slug: string
    pageTitle: string
}) => [
    {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        itemListElement: alternatives.map((tool, index) => {
            const content = tool.locales[lang] || tool.locales.en
            return {
                '@type': 'ListItem',
                position: index + 1,
                name: content.title,
                description: content.description,
                url: `${getWebsiteUrl(`/${slug}`)}#${tool.id}`,
            }
        }),
    },
    createBreadcrumbSchema([
        {
            name: 'Home',
            path: '/',
        },
        {
            name: pageTitle,
            path: `/${slug}`,
        },
    ]),
]
// Section spacing reviewed: RX-04
export const ComparisonPageWrapper: FC<Props> = ({
    config,
    alternatives,
    lang,
}) => {
    const downloadInfo = getWebsiteDownloadInfo()
    const {
        title,
        description,
        ogImage,
        heroTitle,
        heroSubtitle,
        badgeText,
        introParagraphs,
        ctaTitle = 'Stop performing research in public.',
        ctaSubtitle = 'Capture, annotate, and reuse your knowledge privately with Memex.',
    } = config
    const canonicalUrl = getWebsiteUrl(`/${config.slug}`)
    const resolvedOgImage =
        ogImage && !ogImage.includes('/img/')
            ? ogImage
            : SHARED_OG_IMAGE_URLS.comparison
    return (
        <div className={'bg-background text-foreground min-h-screen'}>
            <SEOMeta
                title={title}
                description={description}
                canonicalUrl={canonicalUrl}
                ogImage={resolvedOgImage}
                structuredData={createSchemaMarkup({
                    alternatives,
                    lang,
                    slug: config.slug,
                    pageTitle: title,
                })}
            />

            <section className={'px-4'} style={{ paddingBlock: '10rem' }}>
                <div
                    className={
                        'max-w-225 my-0 mx-auto flex flex-col items-center gap-6'
                    }
                >
                    <Badge variant="info">{badgeText}</Badge>
                    <h1 className={'m-0'}>
                        {heroTitle.prefix}
                        <span>{heroTitle.highlight}</span>
                        {heroTitle.suffix}
                    </h1>
                    <p className={'max-w-175 m-0'}>{heroSubtitle}</p>
                </div>
            </section>

            <section
                className={'px-4 text-muted-foreground'}
                style={{ paddingBlock: '2.5rem' }}
            >
                <div className={'block max-w-200 my-0 mx-auto'}>
                    {introParagraphs.map((p, i) => (
                        <p
                            key={i}
                            dangerouslySetInnerHTML={{
                                __html: p,
                            }}
                        />
                    ))}
                </div>
            </section>

            {(config.type === 'alternatives' || config.type === 'top') && (
                <section
                    className={'px-4 max-w-250 my-0 mx-auto'}
                    style={{ paddingBlock: '2.5rem' }}
                >
                    <h2 className={'mb-12'}>
                        {config.type === 'top'
                            ? lang === 'de'
                                ? 'Die besten Tools im Überblick'
                                : 'The Best Tools at a Glance'
                            : lang === 'de'
                              ? 'Detaillierter Vergleich'
                              : 'Detailed Comparison'}
                    </h2>
                    <div className={'flex flex-col gap-8'}>
                        {alternatives.map((tool) => (
                            <ToolComparisonBlock
                                key={tool.id}
                                tool={tool}
                                lang={lang}
                            />
                        ))}
                    </div>
                </section>
            )}

            {config.type === 'comparison' && (
                <>
                    {config.whoIsItFor && (
                        <section
                            className={'px-4 max-w-250 my-0 mx-auto'}
                            style={{ paddingBlock: '5rem' }}
                        >
                            <h2 className={'mb-12'}>
                                {lang === 'de'
                                    ? 'Für wen ist es?'
                                    : 'Who is it for?'}
                            </h2>
                            <div className={'grid grid-cols-2 gap-8'}>
                                {config.whoIsItFor.map((item, i) => (
                                    <Card key={i}>
                                        <CardPanel>
                                            <div className="flex flex-col gap-6">
                                                <div>
                                                    <Icon
                                                        icon={
                                                            item.icon as IconKeys
                                                        }
                                                    />
                                                </div>
                                                <CardTitle render={<h3 />}>
                                                    {item.title}
                                                </CardTitle>
                                                <CardDescription
                                                    dangerouslySetInnerHTML={{
                                                        __html: item.description,
                                                    }}
                                                />
                                                <Badge variant="info">
                                                    {item.tag}
                                                </Badge>
                                            </div>
                                        </CardPanel>
                                    </Card>
                                ))}
                            </div>
                        </section>
                    )}

                    {config.comparisonTable && (
                        <section
                            className={'px-4 max-w-250 my-0 mx-auto'}
                            style={{ paddingBlock: '2.5rem' }}
                        >
                            <h2 className={'mb-12'}>
                                {lang === 'de'
                                    ? 'Feature-Vergleich'
                                    : 'Feature Comparison'}
                            </h2>
                            <Card className={'overflow-hidden'}>
                                <div
                                    role="region"
                                    aria-label={
                                        lang === 'de'
                                            ? 'Feature-Vergleich'
                                            : 'Feature comparison'
                                    }
                                >
                                    <Table>
                                        <TableHeader>
                                            <TableRow>
                                                <TableHead scope="col">
                                                    Feature
                                                </TableHead>
                                                <TableHead scope="col">
                                                    Memex
                                                </TableHead>
                                                <TableHead scope="col">
                                                    {config.heroTitle.highlight}
                                                </TableHead>
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {config.comparisonTable.map(
                                                (row, i) => (
                                                    <TableRow key={i}>
                                                        <TableHead scope="row">
                                                            {row.feature}
                                                        </TableHead>
                                                        <TableCell
                                                            dangerouslySetInnerHTML={{
                                                                __html: row.memex,
                                                            }}
                                                        />
                                                        <TableCell
                                                            dangerouslySetInnerHTML={{
                                                                __html: row.other,
                                                            }}
                                                        />
                                                    </TableRow>
                                                ),
                                            )}
                                        </TableBody>
                                    </Table>
                                </div>
                            </Card>
                        </section>
                    )}

                    {config.supportedContent && (
                        <section
                            className={'px-4 max-w-250 my-0 mx-auto'}
                            style={{ paddingBlock: '5rem' }}
                        >
                            <h2 className={'mb-12'}>
                                {lang === 'de'
                                    ? 'Unterstützte Inhalte'
                                    : 'Supported Content'}
                            </h2>
                            <div
                                className={
                                    'grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3'
                                }
                            >
                                {config.supportedContent.map((item, i) => (
                                    <Card key={i}>
                                        <CardPanel>
                                            <div className="flex flex-row gap-4">
                                                <Icon
                                                    icon={item.icon as IconKeys}
                                                    originalImage
                                                />
                                                <div>
                                                    <CardTitle render={<h4 />}>
                                                        {item.label}
                                                    </CardTitle>
                                                    <CardDescription>
                                                        {item.description}
                                                    </CardDescription>
                                                </div>
                                            </div>
                                        </CardPanel>
                                    </Card>
                                ))}
                            </div>
                        </section>
                    )}
                </>
            )}

            <section
                className={'px-4 bg-card flex flex-col items-center gap-6'}
                style={{ paddingBlock: '6rem' }}
            >
                <h2>{ctaTitle}</h2>
                <p className={cn('text-muted-foreground', undefined)}>
                    {ctaSubtitle}
                </p>
                <Button
                    variant="link"
                    render={<a href="/auth" aria-label="Get started" />}
                    className={'flex items-center gap-3 mt-4'}
                >
                    <Icon
                        icon={downloadInfo.icon}
                        originalImage={
                            downloadInfo.icon === 'chrome' ||
                            downloadInfo.icon === 'googlePlay'
                        }
                    />
                    Get started
                </Button>
            </section>
        </div>
    )
}
