import { TabsPanel } from '@/features/core/ui/coss/tabs'
import { Button } from '@/features/core/ui/coss/button'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { Input } from '@/features/core/ui/coss/input'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Card, CardPanel } from '@/features/core/ui/coss/card'
import { Badge } from '@/features/core/ui/coss/badge'
import { Empty, EmptyDescription } from '@/features/core/ui/coss/empty'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Tabs } from '@/features/core/ui/coss/tabs'
import { TabsList } from '@/features/core/ui/coss/tabs'
import { TabsTrigger } from '@/features/core/ui/coss/tabs'
import type { CSSProperties, FC } from 'react'

import { useNavigate, useParams } from 'react-router-dom'

import { useLogic } from '@/features/core/logic/use-logic'

import { getWebsiteUrl } from '../../../site-config'
import { SEOMeta } from '../../page-head/ui/seo'
import { useWebsiteDependencies } from '../../../website-dependencies'
import type { SkillMetadata } from '../types'
import { FeaturedSkillsPreviewScrollLogic } from './featured-skills-preview-scroll-logic'
import { FeaturedSkillsSectionLogic } from './featured-skills-section-logic'
import { SkillDetailPageLogic } from './skill-detail-page-logic'
import { SkillsOverviewPageLogic } from './skills-overview-page-logic'
import { useUIContext } from '@/ui-scripts/context-provider'
import {
    CheckIcon,
    ChevronLeftIcon,
    ChevronRightIcon,
    CopyIcon,
} from '@/features/icons'
import { createSkillFaqSchema } from './skill-faq-schema'
import { getSkillPath, SkillCard } from './skill-card'

// Reviewed: RX-04
const SKILLS_PAGE_STYLE = {
    paddingInline: 'clamp(20px, 6vw, 64px)',
    paddingTop: 'clamp(96px, 12vw, 128px)',
    paddingBottom: 'clamp(64px, 10vw, 96px)',
    '--overview-columns': 'minmax(240px, 300px) minmax(0, 1fr)',
    '--detail-columns': 'minmax(160px, 200px) minmax(0, 1fr)',
} as CSSProperties
const skillDetailTabs: Array<{ id: 'how-to-use' | 'skill'; label: string }> = [
    { id: 'how-to-use', label: 'How to use' },
    { id: 'skill', label: 'Skill' },
]

export const LandingSkillsPreviewContent: FC = () => {
    const { state } = useLogic({
        LogicClass: FeaturedSkillsSectionLogic,
        deps: {},
    })
    const websiteInputs1: ConstructorParameters<
        typeof FeaturedSkillsPreviewScrollLogic
    >[0]['initialInputs'] = { refreshKey: state.skills.length }
    const { logic: previewScroll, state: previewScrollState } = useLogic({
        LogicClass: FeaturedSkillsPreviewScrollLogic,
        deps: {},
        inputs: websiteInputs1,
    })
    const openWebsitePath = (path: string) => {
        window.location.assign(path)
    }
    const { setScroller } = previewScroll

    return (
        <div className="relative flex items-center justify-center w-full max-w-295 h-full mx-auto">
            <div
                className={cn(
                    'absolute top-0 left-0 right-0 flex items-start justify-between gap-8 max-md:right-auto max-md:flex-col max-md:max-w-xl',
                    undefined,
                )}
            >
                <div className="max-w-prose">
                    <span
                        className={cn(
                            'wrap-normal m-0 max-w-full wrap-anywhere',
                            undefined,
                        )}
                    >
                        Use cases for Memex
                    </span>
                    <span
                        className={cn(
                            'wrap-normal max-w-prose mt-4 mr-0 mb-0 ml-0 wrap-anywhere',
                            undefined,
                        )}
                    >
                        Discover skills and plugins for Claude, Openclaw, Codex
                        or your favourite agents to tap into your Memex second
                        brain
                    </span>
                </div>
                {state.skills.length > 0 ? (
                    <Button
                        onClick={() => openWebsitePath('/skills')}
                        variant={'outline'}
                        size={'default'}
                    >
                        <ChevronRightIcon className="shrink-0" />
                        {'Browse all skills'}
                    </Button>
                ) : null}
            </div>
            <div
                className={cn(
                    'relative w-full min-w-0 m-auto max-sm:absolute max-sm:right-auto max-sm:bottom-6 max-sm:left-1/2 max-sm:w-screen max-sm:m-0 max-sm:px-6',
                    undefined,
                )}
            >
                <div
                    ref={setScroller}
                    className={cn(
                        'flex flex-nowrap gap-4 overflow-x-auto',
                        undefined,
                    )}
                >
                    {state.loadState === 'error' ? (
                        <Empty
                            className={cn(
                                'block items-stretch justify-normal',
                                undefined,
                            )}
                        >
                            Skills could not be loaded.
                        </Empty>
                    ) : null}
                    {state.loadState === 'pristine' ||
                    state.loadState === 'running' ? (
                        <div
                            className={cn(
                                'flex items-center justify-center w-full min-h-59',
                                undefined,
                            )}
                        >
                            <Spinner role={'status'} aria-label={'Loading'} />
                        </div>
                    ) : null}
                    {state.loadState === 'success' &&
                    state.skills.length === 0 ? (
                        <Empty>
                            <EmptyDescription>
                                No featured skills are available.
                            </EmptyDescription>
                        </Empty>
                    ) : null}
                    {state.skills.map((skill) => (
                        <SkillCard
                            key={skill.id}
                            skill={skill}
                            tagsBelowDescription
                            onInstall={(skillId) =>
                                openWebsitePath(getSkillPath(skillId))
                            }
                        />
                    ))}
                </div>
                {previewScrollState.canScrollLeft ? (
                    <div className="absolute top-0 bottom-0 flex items-center w-18 p-3 pointer-events-none left-0 justify-start">
                        <Button
                            onClick={() =>
                                previewScroll.scrollByDirection('left')
                            }
                            className={cn(
                                'w-11 h-11 pointer-events-auto',
                                undefined,
                            )}
                            variant={'outline'}
                            size={'icon-sm'}
                            aria-label={'Scroll skills left'}
                        >
                            <ChevronLeftIcon className="shrink-0" />
                        </Button>
                    </div>
                ) : null}
                {previewScrollState.canScrollRight ? (
                    <div className="absolute top-0 bottom-0 flex items-center w-18 p-3 pointer-events-none right-0 justify-end">
                        <Button
                            onClick={() =>
                                previewScroll.scrollByDirection('right')
                            }
                            className={cn(
                                'w-11 h-11 pointer-events-auto',
                                undefined,
                            )}
                            variant={'outline'}
                            size={'icon-sm'}
                            aria-label={'Scroll skills right'}
                        >
                            <ChevronRightIcon className="shrink-0" />
                        </Button>
                    </div>
                ) : null}
            </div>
        </div>
    )
}

export const SkillsOverviewPage: FC = () => {
    const navigate = useNavigate()
    const { logic, state } = useLogic({
        LogicClass: SkillsOverviewPageLogic,
        deps: {},
    })

    return (
        <main
            className={cn('min-h-svh text-foreground bg-background', undefined)}
            style={SKILLS_PAGE_STYLE}
        >
            <SEOMeta
                title="Memex Skills"
                description="Discover skills and plugins for Claude, Openclaw, Codex, and other agents powered by your Memex second brain."
                canonicalUrl={getWebsiteUrl('/skills')}
            />
            <div
                className={cn(
                    'grid grid-cols-1 md:grid-cols-(--overview-columns) items-start w-full max-w-295 mx-auto gap-8',
                    undefined,
                )}
            >
                <header className={cn('w-full mt-0 mx-0 mb-4', undefined)}>
                    <span className={cn('wrap-normal m-0', undefined)}>
                        Use cases for Memex
                    </span>
                    <span
                        className={cn(
                            'wrap-normal max-w-190 mt-4 mr-0 mb-0 ml-0',
                            undefined,
                        )}
                    >
                        Discover skills and plugins for Claude, Openclaw, Codex
                        or your favourite agents to tap into your Memex second
                        brain
                    </span>
                </header>
                <Card className="sticky top-24 max-md:static">
                    <CardPanel>
                        <div className="flex flex-col gap-6">
                            <div className="flex flex-col gap-3">
                                <Input
                                    onKeyDown={logic.isolateSearchKeyEvent}
                                    onKeyUp={logic.isolateSearchKeyEvent}
                                    onKeyPress={logic.isolateSearchKeyEvent}
                                    onClick={(event) => event.stopPropagation()}
                                    id="skill-search"
                                    value={state.query}
                                    placeholder="Search skills"
                                    aria-label="Search skills"
                                    onChange={(event) =>
                                        logic.setQuery(event.target.value)
                                    }
                                    size={'default'}
                                />
                                {state.isQueryInvalid ? (
                                    <span className="wrap-normal m-0">
                                        Enter a valid regex.
                                    </span>
                                ) : null}
                            </div>
                            <div className="flex flex-col gap-3">
                                <span className="wrap-normal">Tags</span>
                                <div className="flex flex-wrap gap-2">
                                    {state.availableTags.map((tag) => (
                                        <Button
                                            key={tag}
                                            type="button"
                                            onClick={() => logic.toggleTag(tag)}
                                            className="h-auto min-w-0 min-h-0 min-h-7.5"
                                            aria-pressed={state.selectedTags.includes(
                                                tag,
                                            )}
                                        >
                                            {tag}
                                        </Button>
                                    ))}
                                </div>
                            </div>
                            {state.query.length > 0 ||
                            state.selectedTags.length > 0 ? (
                                <Button
                                    onClick={logic.clearFilters}
                                    variant={'ghost'}
                                    size={'sm'}
                                >
                                    {'Clear filters'}
                                </Button>
                            ) : null}
                        </div>
                    </CardPanel>
                </Card>
                <section
                    className={cn('flex min-w-0 flex-col gap-4', undefined)}
                >
                    {state.loadState === 'error' ? (
                        <Empty
                            className={cn(
                                'block items-stretch justify-normal',
                                undefined,
                            )}
                        >
                            Skills could not be loaded.
                        </Empty>
                    ) : null}
                    {state.loadState === 'pristine' ||
                    state.loadState === 'running' ? (
                        <Spinner />
                    ) : null}
                    {state.loadState === 'success' &&
                    state.filteredSkills.length === 0 ? (
                        <Empty
                            className={cn(
                                'block items-stretch justify-normal',
                                undefined,
                            )}
                        >
                            No skills match your filters.
                        </Empty>
                    ) : null}
                    {state.filteredSkills.map((skill) => (
                        <SkillCard
                            key={skill.id}
                            skill={skill}
                            wide
                            onInstall={(skillId) =>
                                navigate(getSkillPath(skillId))
                            }
                        />
                    ))}
                </section>
            </div>
        </main>
    )
}

export const SkillDetailPage: FC = () => {
    const navigate = useNavigate()
    const { services } = useUIContext()
    const { errorHandling } = useWebsiteDependencies()
    const { skillId } = useParams<{ skillId: string }>()
    const websiteInputs2: ConstructorParameters<
        typeof SkillDetailPageLogic
    >[0]['initialInputs'] = {
        skillId,
        clipboardService: services.clipboard,
    }
    const { logic, state } = useLogic({
        LogicClass: SkillDetailPageLogic,
        deps: { errorHandling },
        inputs: websiteInputs2,
    })
    const detail = state.detail
    const title = detail?.metadata.seoTitle ?? 'Memex Skill'
    const description = detail?.metadata.seoDescription
    const detailPath = skillId == null ? '/skills' : getSkillPath(skillId)
    const faqSchema =
        detail == null
            ? undefined
            : createSkillFaqSchema(detail.metadata, detailPath)

    return (
        <main
            className={cn(
                'flex items-center flex-col min-h-svh text-foreground bg-background',
                undefined,
            )}
            style={SKILLS_PAGE_STYLE}
        >
            <SEOMeta
                title={title}
                description={description}
                ogTitle={title}
                ogDescription={description}
                twitterTitle={title}
                twitterDescription={description}
                canonicalUrl={getWebsiteUrl(detailPath)}
                structuredData={faqSchema}
            />
            <div
                className={cn(
                    'flex justify-center w-full max-w-260 mb-8',
                    undefined,
                )}
            >
                <Button
                    onClick={() => navigate('/skills')}
                    variant={'ghost'}
                    size={'default'}
                >
                    <ChevronLeftIcon className="shrink-0" />
                    {'All skills'}
                </Button>
            </div>
            {state.loadState === 'running' ? (
                <Empty
                    className={cn(
                        'block items-stretch justify-normal',
                        undefined,
                    )}
                >
                    Loading skill...
                </Empty>
            ) : null}
            {state.loadError === 'not-found' ? (
                <Empty
                    className={cn(
                        'block items-stretch justify-normal',
                        undefined,
                    )}
                >
                    Skill not found
                </Empty>
            ) : null}
            {state.loadError === 'load-failed' ? (
                <Alert variant="error">
                    <AlertDescription>
                        We couldn’t load this skill. Try refreshing the page.
                    </AlertDescription>
                </Alert>
            ) : null}
            {detail == null ? null : (
                <>
                    <header
                        className={cn(
                            'flex items-center flex-col justify-center w-full max-w-260 gap-8 mb-10 text-center',
                            undefined,
                        )}
                    >
                        <div
                            className={cn(
                                'min-w-0 flex items-center flex-col',
                                undefined,
                            )}
                        >
                            <span className={cn('wrap-normal m-0', undefined)}>
                                {detail.metadata.title}
                            </span>
                            <span
                                className={cn(
                                    'wrap-normal max-w-190 mt-4 mr-0 mb-0 ml-0',
                                    undefined,
                                )}
                            >
                                {detail.metadata.description}
                            </span>
                            <div
                                aria-label={`${detail.metadata.title} workflow tags`}
                                className={cn(
                                    cn('justify-center mt-6', undefined),
                                    cn(
                                        'flex min-w-0 flex-wrap gap-2',
                                        undefined,
                                    ),
                                )}
                            >
                                {detail.metadata.tags.map((tag) => (
                                    <Badge
                                        key={tag}
                                        className={cn(
                                            'whitespace-normal inline-flex items-center min-h-6.5',
                                            undefined,
                                        )}
                                    >
                                        {tag}
                                    </Badge>
                                ))}
                            </div>
                        </div>
                    </header>
                    <Tabs
                        value={state.activeTab}
                        onValueChange={(value) =>
                            logic.setActiveTab(value as typeof state.activeTab)
                        }
                        className={cn(
                            'grid grid-cols-1 md:grid-cols-(--detail-columns) items-start w-full max-w-260',
                            undefined,
                        )}
                    >
                        <TabsList
                            aria-label="Skill detail sections"
                            className={cn(
                                'sticky top-24 flex flex-col max-md:static max-md:flex-row',
                                undefined,
                            )}
                        >
                            {skillDetailTabs.map((tab) => (
                                <TabsTrigger
                                    key={tab.id}
                                    value={tab.id}
                                    className={cn(
                                        'flex items-center min-h-9.5 md:w-full',
                                        undefined,
                                    )}
                                >
                                    {tab.label}
                                </TabsTrigger>
                            ))}
                        </TabsList>
                        <section className={cn('min-w-0', undefined)}>
                            <TabsPanel value="how-to-use">
                                <Card
                                    dangerouslySetInnerHTML={{
                                        __html: state.howToUseHtml,
                                    }}
                                    className={cn('block w-full', undefined)}
                                />
                            </TabsPanel>
                            <TabsPanel value="skill">
                                {state.copyState === 'error' ? (
                                    <span
                                        className={cn(
                                            'wrap-normal m-0',
                                            undefined,
                                        )}
                                    >
                                        Could not copy the skill text.
                                    </span>
                                ) : null}
                                <div
                                    className={cn('relative w-full', undefined)}
                                >
                                    <Button
                                        onClick={logic.copySkill}
                                        className={cn(
                                            'absolute top-4 right-4 z-1',
                                            undefined,
                                        )}
                                        variant={'default'}
                                        size={'sm'}
                                    >
                                        {state.copyState === 'copied' ? (
                                            <CheckIcon className="shrink-0" />
                                        ) : (
                                            <CopyIcon className="shrink-0" />
                                        )}
                                        {state.copyState === 'copied'
                                            ? 'Copied'
                                            : 'Copy skill'}
                                    </Button>
                                    <pre
                                        className={cn(
                                            'w-full max-h-128 overflow-auto m-0 p-6 whitespace-pre-wrap',
                                            undefined,
                                        )}
                                    >
                                        <code>{detail.markdown}</code>
                                    </pre>
                                </div>
                            </TabsPanel>
                        </section>
                    </Tabs>
                    {detail.metadata.faq == null ||
                    detail.metadata.faq.length === 0 ? null : (
                        <section
                            className={cn('w-full max-w-260 mt-10', undefined)}
                        >
                            <span
                                className={cn(
                                    'wrap-normal mt-0 mx-0 mb-5 text-center',
                                    undefined,
                                )}
                            >
                                FAQ
                            </span>
                            <div
                                className={cn(
                                    'grid grid-cols-2 gap-4 max-md:grid-cols-1',
                                    undefined,
                                )}
                            >
                                {detail.metadata.faq.map((item) => (
                                    <div
                                        key={item.question}
                                        className={cn(
                                            'block items-stretch gap-0 p-0 p-6',
                                            undefined,
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                'wrap-normal m-0',
                                                undefined,
                                            )}
                                        >
                                            {item.question}
                                        </span>
                                        <span
                                            className={cn(
                                                'wrap-normal mt-3 mr-0 mb-0 ml-0',
                                                undefined,
                                            )}
                                        >
                                            {item.answer}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </section>
                    )}
                </>
            )}
        </main>
    )
}

export default SkillsOverviewPage
