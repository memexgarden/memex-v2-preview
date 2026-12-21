import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import {
    DirectComparisonCallToAction,
    DirectComparisonDecisionQaSection,
    DirectComparisonEvidenceGallerySection,
    DirectComparisonFeatureMatrixSection,
    DirectComparisonFinalVerdictSection,
    DirectComparisonFAQSection,
    DirectComparisonImage,
    DirectComparisonMediaFeatureComparisonSection,
    DirectComparisonPageConfig,
    DirectComparisonProduct,
    DirectComparisonProsConsSection,
    DirectComparisonQuickVerdictSection,
    DirectComparisonScreenshotCompareSection,
    DirectComparisonSection,
    DirectComparisonTextBlockSection,
    DirectComparisonSupportedContentTypesSection,
    DirectComparisonToolComparisonListSection,
    DirectComparisonWorkflowTeardownSection,
    DirectComparisonYouTubeEvidenceSection,
} from '../../types'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    Accordion,
    AccordionTrigger,
    AccordionItem,
    AccordionPanel,
} from '@/features/core/ui/coss/accordion'
import { Table, TableHead } from '@/features/core/ui/coss/table'
import { Badge } from '@/features/core/ui/coss/badge'
import { Button } from '@/features/core/ui/coss/button'
import { Card } from '@/features/core/ui/coss/card'
import { secureLinkRel } from '@/utils/secure-link-rel'
import {
    Fragment,
    useEffect,
    type CSSProperties,
    type FC,
    type ReactNode,
} from 'react'
import Icon from '@/features/icons/icon'
import { SEOMeta } from '../../../page-head/ui/seo'
import { SHARED_OG_IMAGE_URLS } from '../../../../site-config'
import {
    createDirectComparisonStructuredData,
    getDirectComparisonCanonicalUrl,
} from '../../schema'
import { ResolvedImage } from '@/features/image-support/ui/resolved-image'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    DirectComparisonChapterNavigationLogic,
    DirectComparisonMediaImagePreviewLogic,
} from '../logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { ChevronLeftIcon, ChevronRightIcon } from '@/features/icons'
import { SourceIcon } from '@/features/icons/source-icon'
import { ContentTypeSupportValue } from './support-value'
import type {
    ReusableComparisonTableProps,
    ReusableComparisonTableRow,
} from './comparison-table-props'

// Reviewed: RX-04
const SECTION_STYLE = { paddingBlock: '3rem' }
import {
    DIRECT_COMPARISON_CONTENT_ICONS,
    createAnchorId,
    getChapterNavigationItems,
    isDirectComparisonContentIcon,
    normalizeComparisonValueToSupportValue,
    type ChapterNavigationItem,
} from './page-helpers'

interface DirectComparisonPageProps {
    config: DirectComparisonPageConfig
}
const OLIVER_X_URL = 'https://x.com/oli_tools'
export const DirectComparisonPage: FC<DirectComparisonPageProps> = ({
    config,
}) => {
    const canonicalUrl = getDirectComparisonCanonicalUrl(config.slug)
    const structuredData = createDirectComparisonStructuredData(config)
    const cta = config.finalCta ?? {
        title: 'Pick the reading app that suits you most',
        description:
            'Memex for real-web research and/or Readwise for the best reader app on the market.',
    }
    const chapterNavigationItems = getChapterNavigationItems(config)
    return (
        <div
            className={'bg-background text-foreground min-h-screen'}
            style={
                {
                    '--hero-min-height': 'clamp(560px, 76vh, 860px)',
                    '--chapter-columns': 'minmax(180px, 220px) minmax(0, 60vw)',
                    '--chapter-nav-max-height': 'calc(100vh - 64px)',
                } as CSSProperties
            }
        >
            <SEOMeta
                title={config.title}
                description={config.description}
                canonicalUrl={canonicalUrl}
                ogImage={config.ogImage ?? SHARED_OG_IMAGE_URLS.comparison}
                ogImageAlt={
                    config.ogImageAlt ??
                    config.hero.image?.alt ??
                    `${config.products.memex.name} and ${config.products.competitor.name} comparison`
                }
                ogImageWidth={config.ogImageWidth}
                ogImageHeight={config.ogImageHeight}
                ogImageType={config.ogImageType}
                ogType="article"
                author={config.hero.author}
                publishedDate={config.hero.publishedDate}
                modifiedDate={config.updatedAt ?? config.lastReviewed}
                structuredData={structuredData}
            />
            <Hero config={config} />
            <div
                className={
                    'relative grid w-full grid-cols-(--chapter-columns) justify-center gap-8'
                }
            >
                <ChapterNavigation items={chapterNavigationItems} />
                <main className={'flex flex-col my-0 mx-auto w-full'}>
                    {config.sections.map((section, index) => (
                        <div
                            id={createAnchorId(section.title, index)}
                            key={`${section.type}-${section.title}-${index}`}
                            className={''}
                        >
                            <SectionRenderer
                                section={section}
                                memexProduct={config.products.memex}
                                competitorProduct={config.products.competitor}
                            />
                        </div>
                    ))}
                    {config.faq && (
                        <div id="faq" className={''}>
                            <FaqSection section={config.faq} />
                        </div>
                    )}
                    <div id="get-started" className={''}>
                        <FinalCta cta={cta} products={config.products} />
                    </div>
                </main>
            </div>
        </div>
    )
}
const ChapterNavigation: FC<{
    items: ChapterNavigationItem[]
}> = ({ items }) => {
    const websiteInputs1: ConstructorParameters<
        typeof DirectComparisonChapterNavigationLogic
    >[0]['initialInputs'] = {
        initialActiveItemId: items[0]?.id ?? '',
    }
    const { logic, state } = useLogic({
        LogicClass: DirectComparisonChapterNavigationLogic,
        deps: {},
        initialInputs: websiteInputs1,
    })
    // Effect: IntersectionObserver on the chapter sections that keeps the
    // active chapter in step with what is scrolled into view.
    useEffect(() => {
        if (items.length === 0) {
            return
        }
        if (typeof IntersectionObserver === 'undefined') {
            logic.setActiveItemId(items[0]?.id ?? '')
            return
        }
        const visibleItemIds = new Set<string>()
        const updateActiveItem = () => {
            const nextActiveItem =
                items.find((item) => visibleItemIds.has(item.id)) ?? items[0]
            logic.setActiveItemId(nextActiveItem?.id ?? '')
        }
        const observer = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    if (!(entry.target instanceof HTMLElement)) {
                        continue
                    }
                    if (entry.isIntersecting) {
                        visibleItemIds.add(entry.target.id)
                    } else {
                        visibleItemIds.delete(entry.target.id)
                    }
                }
                updateActiveItem()
            },
            {
                root: null,
                rootMargin: '-35% 0px -55% 0px',
                threshold: 0,
            },
        )
        for (const item of items) {
            const section = document.getElementById(item.id)
            if (section) {
                observer.observe(section)
            }
        }
        return () => {
            observer.disconnect()
        }
    }, [items, logic])
    if (items.length === 0) {
        return null
    }
    return (
        <nav
            aria-label="Page chapters"
            className={
                'sticky top-8 mt-12 flex max-h-(--chapter-nav-max-height) flex-col self-start'
            }
        >
            <ScrollArea className={'flex flex-col'}>
                <div className={'pt-1 pr-0 pb-1 pl-4'}>
                    <div className={'mb-3'}>Chapters</div>
                    <ol className={'flex flex-col gap-2 m-0 p-0'}>
                        {items.map((item) => (
                            <li key={item.id}>
                                <Button
                                    variant="link"
                                    render={
                                        <a
                                            href={`#${item.id}`}
                                            aria-label={item.title}
                                            rel={secureLinkRel(
                                                undefined,
                                                undefined,
                                            )}
                                        />
                                    }
                                    aria-current={
                                        item.id === state.activeItemId
                                            ? 'location'
                                            : undefined
                                    }
                                >
                                    {item.title}
                                </Button>
                            </li>
                        ))}
                    </ol>
                </div>
            </ScrollArea>
        </nav>
    )
}
const Hero: FC<{
    config: DirectComparisonPageConfig
}> = ({ config }) => {
    return (
        <section
            className={
                'overflow-hidden items-end flex relative bg-background min-h-(--hero-min-height) px-4'
            }
            style={SECTION_STYLE}
        >
            {config.hero.image && <HeroCoverImage image={config.hero.image} />}
            <div
                className={
                    'flex flex-col justify-end gap-8 m-0 max-w-300 relative w-full'
                }
            >
                <div className={'grid gap-6 w-full max-w-270'}>
                    {config.hero.eyebrow && (
                        <p className={'m-0'}>{config.hero.eyebrow}</p>
                    )}
                    <h1 className="m-0 whitespace-pre-line">
                        {config.hero.title}
                    </h1>
                    <p className={'m-0 w-full max-w-260'}>
                        {config.hero.subtitle}
                    </p>
                    {(config.hero.author || config.hero.publishedDate) && (
                        <div
                            className={
                                'text-base m-0 flex flex-wrap gap-3 items-center'
                            }
                        >
                            {config.hero.author && (
                                <span
                                    className={'inline-flex items-center gap-4'}
                                >
                                    {config.hero.authorImage && (
                                        <ResolvedImage
                                            src={config.hero.authorImage}
                                            srcSet={
                                                config.hero.authorImageSrcSet
                                            }
                                            component="img"
                                            className="size-10 object-cover"
                                            sizes={
                                                config.hero.authorImageSizes ??
                                                '42px'
                                            }
                                            alt={`${config.hero.author} author`}
                                            width="42"
                                            height="42"
                                            loading="eager"
                                            decoding="async"
                                        />
                                    )}
                                    <span
                                        className={
                                            'text-muted-foreground text-base'
                                        }
                                    >
                                        {config.hero.author}
                                    </span>

                                    <LazyTooltip
                                        render={
                                            <span className="inline-flex" />
                                        }
                                        content={'Oli on X'}
                                    >
                                        <Button
                                            aria-label="Oli on X"
                                            variant="outline"
                                            size="icon-sm"
                                            onClick={() => {
                                                window.open(
                                                    OLIVER_X_URL,
                                                    '_blank',
                                                    'noopener,noreferrer',
                                                )
                                            }}
                                            className={''}
                                        >
                                            <Icon icon="xLogo" size="14px" />
                                        </Button>
                                    </LazyTooltip>
                                </span>
                            )}
                            {config.hero.publishedDate && (
                                <span className={''}>
                                    Published{' '}
                                    {new Date(
                                        config.hero.publishedDate,
                                    ).toLocaleDateString('en-US', {
                                        year: 'numeric',
                                        month: 'long',
                                        day: 'numeric',
                                    })}
                                </span>
                            )}
                        </div>
                    )}
                    <p className="m-0 text-sm text-muted-foreground">
                        {config.disclosure}
                    </p>
                </div>
            </div>
        </section>
    )
}
const HeroCoverImage: FC<{
    image: DirectComparisonImage
}> = ({ image }) => (
    <picture
        className={
            'items-end flex h-full inset-0 justify-center absolute w-full z-0'
        }
    >
        <ResolvedImage
            src={image.src}
            srcSet={image.srcSet}
            component="img"
            className="block h-auto max-h-full max-w-full w-full"
            sizes={image.sizes ?? '100vw'}
            alt={image.alt}
            width={image.width}
            height={image.height}
            loading={image.priority === false ? 'lazy' : 'eager'}
            fetchPriority={image.priority === false ? 'auto' : 'high'}
            decoding="async"
        />
    </picture>
)
const SectionRenderer: FC<{
    section: DirectComparisonSection
    memexProduct: DirectComparisonProduct
    competitorProduct: DirectComparisonProduct
}> = ({ section, memexProduct, competitorProduct }) => {
    const memexName = memexProduct.name
    const competitorName = competitorProduct.name
    switch (section.type) {
        case 'textBlock':
            return <TextBlock section={section} />
        case 'quickVerdict':
            return (
                <QuickVerdict
                    section={section}
                    competitorName={competitorName}
                />
            )
        case 'evidenceGallery':
            return <EvidenceGallery section={section} />
        case 'screenshotCompare':
            return <ScreenshotCompare section={section} />
        case 'youtubeEvidence':
            return <YouTubeEvidence section={section} />
        case 'featureMatrix':
            return (
                <ReusableComparisonTable
                    title={section.title}
                    caption={section.caption}
                    leftHeader={null}
                    leftHeaderAriaLabel="Feature"
                    memexHeader={<ProductHeaderLogo product={memexProduct} />}
                    competitorHeader={
                        <ProductHeaderLogo product={competitorProduct} />
                    }
                    rows={buildFeatureMatrixRows(section)}
                />
            )
        case 'supportedContentTypes':
            return (
                <ReusableComparisonTable
                    title=""
                    leftHeader={null}
                    leftHeaderAriaLabel="Content type"
                    memexHeader={<ProductHeaderLogo product={memexProduct} />}
                    competitorHeader={
                        <ProductHeaderLogo product={competitorProduct} />
                    }
                    rows={buildSupportedContentRows(section)}
                />
            )
        case 'toolComparisonList':
            return <ToolComparisonList section={section} />
        case 'mediaFeatureComparison':
            return (
                <MediaFeatureComparison
                    section={section}
                    memexProduct={memexProduct}
                    competitorProduct={competitorProduct}
                />
            )
        case 'prosCons':
            return <ProsCons section={section} />
        case 'workflowTeardown':
            return (
                <WorkflowTeardown
                    section={section}
                    memexName={memexName}
                    competitorName={competitorName}
                />
            )
        case 'decisionQa':
            return <DecisionQa section={section} />
        case 'finalVerdict':
            return <FinalVerdict section={section} />
        default:
            return null
    }
}
const TextBlock: FC<{
    section: DirectComparisonTextBlockSection
}> = ({ section }) => (
    <section className={'px-4'} style={SECTION_STYLE}>
        <div className={'my-0 mx-auto max-w-210'}>
            <h2 className={'mt-0 mr-auto mb-8 ml-auto max-w-210'}>
                {section.title}
            </h2>
            {section.body.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
            ))}
        </div>
    </section>
)
const QuickVerdict: FC<{
    section: DirectComparisonQuickVerdictSection
    competitorName: string
}> = ({ section, competitorName }) => (
    <section className={'px-4'} style={SECTION_STYLE}>
        <h2 className={'mt-0 mr-auto mb-8 ml-auto max-w-210'}>
            {section.title}
        </h2>
        <div className={'grid gap-6 grid-cols-2 my-0 mx-auto max-w-260'}>
            <Card className={'block'}>
                <h3 className={'mt-0 mr-0 mb-4 ml-0'}>Choose Memex if...</h3>
                <ul
                    className={
                        'text-muted-foreground flex flex-col gap-2 m-0 pl-6'
                    }
                >
                    {section.memexReasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                    ))}
                </ul>
            </Card>
            <Card className={'block'}>
                <h3 className={'mt-0 mr-0 mb-4 ml-0'}>
                    Choose {competitorName} if...
                </h3>
                <ul
                    className={
                        'text-muted-foreground flex flex-col gap-2 m-0 pl-6'
                    }
                >
                    {section.competitorReasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                    ))}
                </ul>
            </Card>
        </div>
    </section>
)
const EvidenceGallery: FC<{
    section: DirectComparisonEvidenceGallerySection
}> = ({ section }) => (
    <section className={'px-4'} style={SECTION_STYLE}>
        <header
            className={
                'flex flex-col gap-3 mt-0 mr-auto mb-8 ml-auto max-w-210'
            }
        >
            <h2 className={'mt-0 mr-auto mb-8 ml-auto max-w-210'}>
                {section.title}
            </h2>
            {section.description && (
                <p className={'m-0'}>{section.description}</p>
            )}
        </header>
        <div className={'grid gap-6 grid-cols-2 my-0 mx-auto max-w-260'}>
            {section.images.map((image) => (
                <figure
                    key={image.src}
                    className={'bg-card m-0 overflow-hidden'}
                >
                    <ResponsiveImage image={image} />
                    {image.caption && <figcaption>{image.caption}</figcaption>}
                </figure>
            ))}
        </div>
    </section>
)
const ScreenshotCompare: FC<{
    section: DirectComparisonScreenshotCompareSection
}> = ({ section }) => (
    <section className={'px-4'} style={SECTION_STYLE}>
        <header
            className={
                'flex flex-col gap-3 mt-0 mr-auto mb-8 ml-auto max-w-210'
            }
        >
            <h2 className={'mt-0 mr-auto mb-8 ml-auto max-w-210'}>
                {section.title}
            </h2>
            {section.description && (
                <p className={'m-0'}>{section.description}</p>
            )}
        </header>
        <div className={'grid gap-6 grid-cols-2 my-0 mx-auto max-w-260'}>
            <figure className={'bg-card m-0 overflow-hidden'}>
                <div className={'pt-4 pr-4 pb-0 pl-4'}>{section.leftLabel}</div>
                <ResponsiveImage image={section.leftImage} />
                {section.leftImage.caption && (
                    <figcaption>{section.leftImage.caption}</figcaption>
                )}
            </figure>
            <figure className={'bg-card m-0 overflow-hidden'}>
                <div className={'pt-4 pr-4 pb-0 pl-4'}>
                    {section.rightLabel}
                </div>
                <ResponsiveImage image={section.rightImage} />
                {section.rightImage.caption && (
                    <figcaption>{section.rightImage.caption}</figcaption>
                )}
            </figure>
        </div>
    </section>
)
const YouTubeEvidence: FC<{
    section: DirectComparisonYouTubeEvidenceSection
}> = ({ section }) => (
    <section className={'px-4'} style={SECTION_STYLE}>
        <header
            className={
                'flex flex-col gap-3 mt-0 mr-auto mb-8 ml-auto max-w-210'
            }
        >
            <h2 className={'mt-0 mr-auto mb-8 ml-auto max-w-210'}>
                {section.title}
            </h2>
            {section.description && (
                <p className={'m-0'}>{section.description}</p>
            )}
        </header>
        <div
            className={
                'grid grid-cols-1 gap-6 md:grid-cols-12 my-0 mx-auto max-w-260'
            }
        >
            {/* oxlint-disable-next-line react/iframe-missing-sandbox -- a cross-origin YouTube embed needs allow-scripts together with allow-same-origin, which the rule does not accept */}
            <iframe
                title={section.videoTitle}
                src={`https://www.youtube.com/embed/${section.youtubeVideoId}`}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                loading="lazy"
                className={'aspect-video bg-background w-full md:col-span-7'}
            />
            <Card className={'block md:col-span-5'}>
                <h3 className={'mt-0 mr-0 mb-4 ml-0'}>{section.videoTitle}</h3>
                <p>{section.videoDescription}</p>
                {section.summary && <p>{section.summary}</p>}
                {section.transcript && (
                    <Accordion className={''}>
                        <AccordionItem value="transcript">
                            <AccordionTrigger className={'justify-start'}>
                                Video transcript
                            </AccordionTrigger>

                            <AccordionPanel keepMounted>
                                <p>{section.transcript}</p>
                            </AccordionPanel>
                        </AccordionItem>
                    </Accordion>
                )}
            </Card>
        </div>
    </section>
)
const ReusableComparisonTable: FC<ReusableComparisonTableProps> = ({
    title,
    caption,
    leftHeader,
    leftHeaderAriaLabel,
    memexHeader,
    competitorHeader,
    rows,
}) => (
    <section className={'px-4'} style={SECTION_STYLE}>
        <header
            className={
                'flex flex-col gap-3 mt-0 mr-auto mb-8 ml-auto max-w-210'
            }
        >
            {title ? (
                <h2 className={'mt-0 mr-auto mb-8 ml-auto max-w-210'}>
                    {title}
                </h2>
            ) : null}
        </header>
        <div className={'bg-card my-0 mx-auto w-full max-w-330'}>
            <Table className={''}>
                {caption && <caption>{caption}</caption>}
                <thead>
                    <tr>
                        <th scope="col" aria-label={leftHeaderAriaLabel}>
                            {leftHeader}
                        </th>
                        <th scope="col">{memexHeader}</th>
                        <th scope="col">{competitorHeader}</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row) =>
                        row.kind === 'group' ? (
                            <tr key={row.key}>
                                <TableHead colSpan={3} scope="rowgroup">
                                    {row.label}
                                </TableHead>
                            </tr>
                        ) : (
                            <tr key={row.key}>
                                <th scope="row">{row.label}</th>
                                <td>{row.memex}</td>
                                <td>{row.competitor}</td>
                            </tr>
                        ),
                    )}
                </tbody>
            </Table>
        </div>
    </section>
)
const buildFeatureMatrixRows = (
    section: DirectComparisonFeatureMatrixSection,
): ReusableComparisonTableRow[] =>
    section.groups.flatMap((group) => [
        ...(group.title
            ? [
                  {
                      kind: 'group' as const,
                      key: `${group.title}-group`,
                      label: group.title,
                  },
              ]
            : []),
        ...group.rows.map((row) => ({
            kind: 'row' as const,
            key: `${group.title}-${row.feature}`,
            label: (
                <Badge
                    className={
                        'whitespace-normal items-center justify-start flex min-h-full w-full'
                    }
                >
                    {row.feature}
                </Badge>
            ),
            memex: (
                <ContentTypeSupportValue
                    value={normalizeComparisonValueToSupportValue(row.memex)}
                />
            ),
            competitor: (
                <ContentTypeSupportValue
                    value={normalizeComparisonValueToSupportValue(
                        row.competitor,
                    )}
                />
            ),
        })),
    ])
const buildSupportedContentRows = (
    section: DirectComparisonSupportedContentTypesSection,
): ReusableComparisonTableRow[] => [
    ...(section.title
        ? [
              {
                  kind: 'group' as const,
                  key: `${section.title}-separator`,
                  label: section.title,
              },
          ]
        : []),
    ...section.items.map((item) => {
        const isThemeColoredIcon =
            item.icon === 'globe' ||
            item.icon === 'highlight' ||
            item.icon === 'imageIcon' ||
            item.icon === 'rss'
        const itemIcon = item.icon ? (
            <SourceIcon
                icon={
                    isDirectComparisonContentIcon(item.icon)
                        ? DIRECT_COMPARISON_CONTENT_ICONS[item.icon]
                        : item.icon
                }
                originalImage={
                    item.useOriginalIcon === true && !isThemeColoredIcon
                }
            />
        ) : null
        return {
            kind: 'row' as const,
            key: item.label,
            label: (
                <>
                    <Badge
                        className={
                            'whitespace-normal items-center justify-start flex min-h-full w-full'
                        }
                    >
                        {itemIcon}
                        {item.label}
                    </Badge>
                    {item.notes && (
                        <p className="mt-1 whitespace-normal text-sm font-normal text-muted-foreground">
                            {item.notes}
                        </p>
                    )}
                </>
            ),
            memex: <ContentTypeSupportValue value={item.memex} />,
            competitor: <ContentTypeSupportValue value={item.competitor} />,
        }
    }),
]
const ProductHeaderLogo: FC<{
    product: DirectComparisonProduct
}> = ({ product }) => (
    <span
        aria-label={product.name}
        className={
            'items-center inline-flex gap-3 justify-center min-h-full w-full'
        }
    >
        {product.logoIcon && (
            <Icon
                icon={product.logoIcon}
                originalImage={product.useOriginalLogoIcon}
            />
        )}
        <span>{product.name}</span>
    </span>
)
const ToolComparisonList: FC<{
    section: DirectComparisonToolComparisonListSection
}> = ({ section }) => (
    <section className={'px-4'} style={SECTION_STYLE}>
        <h2 className={'mt-0 mr-auto mb-8 ml-auto max-w-210'}>
            {section.title}
        </h2>
        <div className={'grid gap-6 grid-cols-2 my-0 mx-auto max-w-260'}>
            {[section.memex, section.competitor].map((list) => (
                <Card key={list.title} className={'block'}>
                    <h3 className={'mt-0 mr-0 mb-4 ml-0'}>{list.title}</h3>
                    <ul
                        className={
                            'text-muted-foreground flex flex-col gap-2 m-0 pl-6'
                        }
                    >
                        {list.items.map((item) => (
                            <li key={item}>{item}</li>
                        ))}
                    </ul>
                </Card>
            ))}
        </div>
    </section>
)
const MediaFeatureComparison: FC<{
    section: DirectComparisonMediaFeatureComparisonSection
    memexProduct: DirectComparisonProduct
    competitorProduct: DirectComparisonProduct
}> = ({ section, memexProduct, competitorProduct }) => (
    <section className={'px-4'} style={SECTION_STYLE}>
        <header
            className={
                'flex flex-col gap-3 mt-0 mr-auto mb-8 ml-auto max-w-210'
            }
        >
            <h2 className={'mt-0 mr-auto mb-8 ml-auto max-w-210'}>
                {section.title}
            </h2>
            {section.description && (
                <p className={'m-0'}>{section.description}</p>
            )}
        </header>
        {section.items.map((item) => (
            <article
                key={item.title}
                className={
                    'flex flex-col gap-4 mt-6 mr-auto mb-0 ml-auto w-full max-w-330'
                }
            >
                <h3 className={'mt-16 mr-0 mb-0 ml-0'}>{item.title}</h3>
                <div className={'grid gap-6 grid-cols-1'}>
                    {[
                        {
                            product: memexProduct,
                            entry: item.memex,
                        },
                        {
                            product: competitorProduct,
                            entry: item.competitor,
                        },
                    ].map((tool) => (
                        <Card
                            key={`${item.title}-${tool.product.name}`}
                            className={'block'}
                        >
                            <h4
                                className={
                                    'items-center flex mt-0 mr-0 mb-4 ml-0'
                                }
                            >
                                <ProductHeaderLogo product={tool.product} />
                            </h4>
                            <p className={'mt-0 mr-0 mb-4 ml-0'}>
                                {tool.entry.text}
                            </p>
                            <MediaImagePreview images={tool.entry.images} />
                        </Card>
                    ))}
                </div>
            </article>
        ))}
    </section>
)
const MediaImagePreview: FC<{
    images: DirectComparisonImage[]
}> = ({ images }) => {
    const { logic, state } = useLogic({
        LogicClass: DirectComparisonMediaImagePreviewLogic,
        deps: {},
    })
    const hasMultipleImages = images.length > 1
    const activeImage = images[state.activeIndex]
    if (!activeImage) {
        return null
    }
    const showPreviousImage = () => {
        logic.showPrevious(images.length)
    }
    const showNextImage = () => {
        logic.showNext(images.length)
    }
    return (
        <figure className={'bg-card m-0 overflow-hidden min-w-0'}>
            {hasMultipleImages && (
                <div className={'flex items-center justify-between p-3'}>
                    <div className={'flex'}>
                        <Button
                            aria-label="Show previous image"
                            onClick={showPreviousImage}
                            className={''}
                            variant="ghost"
                            size="icon-sm"
                        >
                            <ChevronLeftIcon className="shrink-0" />
                        </Button>
                    </div>
                    <div
                        aria-label="Image selection"
                        className={'items-center flex gap-2 justify-center'}
                    >
                        {images.map((image, index) => (
                            <Button
                                key={`${image.src}-${index}`}
                                type="button"
                                aria-label={`Show image ${index + 1}`}
                                aria-current={
                                    index === state.activeIndex
                                        ? 'true'
                                        : undefined
                                }
                                onClick={() => logic.setActiveIndex(index)}
                                className={''}
                            />
                        ))}
                    </div>
                    <div className={'flex'}>
                        <Button
                            aria-label="Show next image"
                            onClick={showNextImage}
                            className={''}
                            variant="ghost"
                            size="icon-sm"
                        >
                            <ChevronRightIcon className="shrink-0" />
                        </Button>
                    </div>
                </div>
            )}
            <div className={'relative'}>
                <ResponsiveImage image={activeImage} />
            </div>
            {activeImage.caption && (
                <figcaption className={'text-sm p-3'}>
                    {activeImage.caption}
                </figcaption>
            )}
        </figure>
    )
}
const ProsCons: FC<{
    section: DirectComparisonProsConsSection
}> = ({ section }) => (
    <section className={'px-4'} style={SECTION_STYLE}>
        <h2 className={'mt-0 mr-auto mb-8 ml-auto max-w-210'}>
            {section.title}
        </h2>
        <div className={'grid gap-6 grid-cols-2 my-0 mx-auto max-w-260'}>
            {[section.memex, section.competitor].map((list) => (
                <Card key={list.title} className={'block'}>
                    <h3 className={'mt-0 mr-0 mb-4 ml-0'}>{list.title}</h3>
                    <h4 className={'mt-6 mr-0 mb-2 ml-0'}>Pros</h4>
                    <ul
                        className={
                            'text-muted-foreground flex flex-col gap-2 m-0 pl-6'
                        }
                    >
                        {list.pros.map((item) => (
                            <li key={item}>{item}</li>
                        ))}
                    </ul>
                    <h4 className={'mt-6 mr-0 mb-2 ml-0'}>Cons</h4>
                    <ul
                        className={
                            'text-muted-foreground flex flex-col gap-2 m-0 pl-6'
                        }
                    >
                        {list.cons.map((item) => (
                            <li key={item}>{item}</li>
                        ))}
                    </ul>
                </Card>
            ))}
        </div>
    </section>
)
const WorkflowTeardown: FC<{
    section: DirectComparisonWorkflowTeardownSection
    memexName: string
    competitorName: string
}> = ({ section, memexName, competitorName }) => (
    <section className={'px-4'} style={SECTION_STYLE}>
        <header
            className={
                'flex flex-col gap-3 mt-0 mr-auto mb-8 ml-auto max-w-210'
            }
        >
            <h2 className={'mt-0 mr-auto mb-8 ml-auto max-w-210'}>
                {section.title}
            </h2>
            {section.description && (
                <p className={'m-0'}>{section.description}</p>
            )}
        </header>
        <div className={'flex flex-col gap-6 my-0 mx-auto max-w-230'}>
            {section.steps.map((step, index) => (
                <article
                    key={step.title}
                    className={'flex items-start gap-4 p-6'}
                >
                    <div
                        className={
                            'flex h-8 w-8 shrink-0 items-center justify-center'
                        }
                    >
                        {index + 1}
                    </div>
                    <div className={'min-w-0 flex-1'}>
                        <h3 className={'mt-0 mr-0 mb-4 ml-0'}>{step.title}</h3>
                        <p>{step.observation}</p>
                        <div className={'grid gap-4 grid-cols-2 mt-4'}>
                            <p>
                                <strong>{memexName}:</strong> {step.memex}
                            </p>
                            <p>
                                <strong>{competitorName}:</strong>{' '}
                                {step.competitor}
                            </p>
                        </div>
                    </div>
                </article>
            ))}
        </div>
    </section>
)
const DecisionQa: FC<{
    section: DirectComparisonDecisionQaSection
}> = ({ section }) => (
    <section className={'px-4'} style={SECTION_STYLE}>
        <h2 className={'mt-0 mr-auto mb-8 ml-auto max-w-210'}>
            {section.title}
        </h2>
        <div className={'flex flex-col gap-4 my-0 mx-auto max-w-210'}>
            {section.questions.map((item) => (
                <article key={item.question} className={'pb-4'}>
                    <h3>{item.question}</h3>
                    <p>{item.answer}</p>
                </article>
            ))}
        </div>
    </section>
)
const FinalVerdict: FC<{
    section: DirectComparisonFinalVerdictSection
}> = ({ section }) => (
    <section className={'px-4'} style={SECTION_STYLE}>
        <Card className={'block my-0 mx-auto max-w-210'}>
            <h2 className={'mt-0 mr-auto mb-8 ml-auto max-w-210'}>
                {section.title}
            </h2>
            <p>{section.body}</p>
            <ul
                className={'text-muted-foreground flex flex-col gap-2 m-0 pl-6'}
            >
                {section.recommendationBullets.map((item) => (
                    <li key={item}>{item}</li>
                ))}
            </ul>
        </Card>
    </section>
)
const FaqSection: FC<{
    section: DirectComparisonFAQSection
}> = ({ section }) => (
    <section className={'px-4'} style={SECTION_STYLE}>
        <h2 className={'mt-0 mr-auto mb-8 ml-auto max-w-210'}>
            {section.title}
        </h2>
        <dl className={'flex flex-col gap-4 my-0 mx-auto max-w-210'}>
            {section.items.map((item) => (
                <div key={item.question} className={'pb-4'}>
                    <dt className={'text-foreground mt-0 mr-0 mb-2 ml-0'}>
                        {item.question}
                    </dt>
                    <dd className={'text-muted-foreground m-0'}>
                        {item.answer}
                    </dd>
                </div>
            ))}
        </dl>
    </section>
)
const FinalCta: FC<{
    cta: DirectComparisonCallToAction
    products: DirectComparisonPageConfig['products']
}> = ({ cta, products }) => {
    const actions = cta.actions ?? [
        {
            label: 'Get started with Memex',
            href: '/auth',
            product: 'memex' as const,
        },
        {
            label: `Get started with ${products.competitor.name.replace(' Reader', '')}`,
            href: products.competitor.url ?? '#',
            product: 'competitor' as const,
        },
    ]
    return (
        <section
            className={'flex flex-col items-center gap-4 px-4'}
            style={{ paddingBlock: '5rem' }}
        >
            <h2>{cta.title}</h2>
            <p>
                {cta.description.split('\n').map((line, index) => (
                    <Fragment key={line}>
                        {line}
                        {index < cta.description.split('\n').length - 1 ? (
                            <br />
                        ) : null}
                    </Fragment>
                ))}
            </p>
            <div
                className={
                    'items-center flex flex-wrap gap-3 justify-center mt-2'
                }
            >
                {actions.map((action) => {
                    const product = products[action.product]
                    const isExternal = /^https?:\/\//.test(action.href)
                    return (
                        <Button
                            variant="link"
                            render={
                                <a
                                    href={action.href}
                                    aria-label={action.label}
                                    rel={
                                        isExternal
                                            ? 'noopener noreferrer'
                                            : undefined
                                    }
                                    target={isExternal ? '_blank' : undefined}
                                />
                            }
                            key={`${action.product}-${action.href}`}
                            className={
                                'items-center inline-flex gap-2 justify-center min-w-55'
                            }
                        >
                            {product.logoIcon && (
                                <Icon icon={product.logoIcon} />
                            )}
                            <span>{action.label}</span>
                        </Button>
                    )
                })}
            </div>
        </section>
    )
}
const ResponsiveImage: FC<{
    image: DirectComparisonImage
}> = ({ image }) => (
    <picture>
        <ResolvedImage
            src={image.src}
            srcSet={image.srcSet}
            component={'img'}
            sizes={image.sizes}
            alt={image.alt}
            width={image.width}
            height={image.height}
            loading="lazy"
            decoding="async"
        />
    </picture>
)
