import { useRef } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Badge } from '@/features/core/ui/coss/badge'
import { Card, CardPanel } from '@/features/core/ui/coss/card'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    SUPPORTED_CONTENT_PILLS,
    type SupportedContentPill,
} from '@/features/core/ui/components/supported-content-pills'
import { ArrowUpIcon } from '@/features/icons'
import Icon from '@/features/icons/icon'
import { SourceIcon } from '@/features/icons/source-icon'
import type { IconKeys } from '@/features/icons/types'
import { LoopingTrack } from '../../landing-page-shared/ui/looping-track'
import { useInView } from '../../landing-page-shared/ui/view-hooks'
import { LANDING_PAGE_CHAT_PROMPTS } from './content'
import {
    BELOW_FOLD_PRELOAD_MARGIN,
    DeferredTypingPrompt,
} from './deferred-feature-preview'
import { INTEGRATION_SERVICE_PILLS } from './mcp-simulation-logic'

type IntegrationServicePill = {
    id: string
    label: string
    icon?: IconKeys
    iconWidth?: string
    lettermark?: string
    invertIcon?: boolean
}

const INTEGRATE_STEP_SERVICE_PILLS: ReadonlyArray<IntegrationServicePill> = [
    { id: 'chatgpt', label: 'ChatGPT', icon: 'openAIicon', invertIcon: true },
    { id: 'codex', label: 'Codex', icon: 'openAIicon', invertIcon: true },
    { id: 'claude', label: 'Claude', icon: 'claude' },
    { id: 'obsidian', label: 'Obsidian', icon: 'obsidianLogo' },
    { id: 'notebooklm', label: 'NotebookLM', icon: 'googleLogo' },
    { id: 'notion', label: 'Notion', icon: 'notion', invertIcon: true },
] as const

const HERO_SUPPORTED_CONTENT_PILLS: ReadonlyArray<SupportedContentPill> =
    SUPPORTED_CONTENT_PILLS.flatMap((pill): SupportedContentPill[] => {
        if (['ebooks', 'audiobooks', 'kindle'].includes(pill.id)) {
            return []
        }
        if (pill.id === 'x-posts-videos-images') {
            return ['Posts', 'Videos', 'Images'].map((label) => ({
                id: `x-${label.toLowerCase()}`,
                label,
                icon: 'xLogo',
                useOriginalImage: true,
            }))
        }
        if (pill.id === 'linkedin') {
            return ['Posts', 'Profiles'].map((label) => ({
                id: `linkedin-${label.toLowerCase()}`,
                label,
                icon: 'linkedin',
                useOriginalImage: true,
            }))
        }
        return [pill]
    })

export function IntegrationTypingPreview({
    hero = false,
    scrollViewportElement = null,
}: {
    hero?: boolean
    scrollViewportElement?: HTMLDivElement | null
}) {
    const previewRef = useRef<HTMLDivElement | null>(null)
    const hasEnteredView = useInView(previewRef, {
        root: scrollViewportElement,
        amount: 0.35,
        once: true,
    })
    const shouldLoadTyping = useInView(previewRef, {
        root: scrollViewportElement,
        margin: BELOW_FOLD_PRELOAD_MARGIN,
        once: true,
    })
    const isCurrentlyVisible = useInView(previewRef, {
        root: scrollViewportElement,
        amount: 0.1,
    })
    const isTypingActive = hero || isCurrentlyVisible
    return (
        <div
            ref={previewRef}
            aria-label="Integrate feature"
            data-content-preview="integrate-chat-shell"
            data-hero-preview={hero || undefined}
            className={cn(
                'flex w-full flex-col items-center',
                hero ? 'mt-12 max-w-4xl gap-8' : 'max-w-xl gap-3 p-2',
            )}
        >
            <div
                className={cn(
                    'relative z-1 flex w-full flex-col gap-3',
                    hero ? 'max-w-155' : 'max-w-135',
                    !hero &&
                        !hasEnteredView &&
                        'translate-y-8 scale-98 opacity-0 motion-reduce:translate-y-0 motion-reduce:scale-100',
                )}
            >
                <Card>
                    <CardPanel className="flex min-h-34 flex-col text-left">
                        <div className="flex flex-1 flex-col gap-3">
                            <div className="min-h-12 flex-1 text-base text-foreground">
                                {hero || shouldLoadTyping ? (
                                    <DeferredTypingPrompt
                                        prompts={LANDING_PAGE_CHAT_PROMPTS}
                                        preserveWhitespace
                                        options={{
                                            typingDelayMs: hero ? 30 : 24,
                                            deletingDelayMs: hero ? 14 : 5,
                                            holdDelayMs: hero ? 3200 : 1800,
                                            startDelayMs: hero ? 1500 : 120,
                                            isActive: isTypingActive,
                                            loop: true,
                                            pauseWhenHidden: true,
                                        }}
                                    />
                                ) : (
                                    <span
                                        aria-hidden="true"
                                        className="ms-0.5 inline-block h-lh w-0.5 bg-foreground align-bottom"
                                    />
                                )}
                            </div>
                            <div className="flex items-center justify-end gap-4">
                                {hero ? (
                                    <p className="me-auto flex flex-wrap items-center gap-2.5 text-muted-foreground text-sm max-sm:flex-nowrap max-sm:gap-1.5">
                                        <span className="whitespace-nowrap">
                                            Built for
                                        </span>
                                        <span
                                            aria-label="ChatGPT, Claude, Grok, OpenClaw, and Hermes"
                                            className="inline-flex items-center gap-3 max-sm:gap-2"
                                        >
                                            {INTEGRATION_SERVICE_PILLS.map(
                                                (service) => (
                                                    <LazyTooltip
                                                        key={service.id}
                                                        content={service.label}
                                                        render={
                                                            <span
                                                                aria-label={
                                                                    service.label
                                                                }
                                                                className="inline-flex items-center justify-center"
                                                            />
                                                        }
                                                    >
                                                        <Icon
                                                            icon={service.icon}
                                                            originalImage={
                                                                service.invertIcon !==
                                                                true
                                                            }
                                                            className="shrink-0"
                                                            size="20px"
                                                        />
                                                    </LazyTooltip>
                                                ),
                                            )}
                                        </span>
                                    </p>
                                ) : null}
                                <span
                                    aria-hidden="true"
                                    className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
                                >
                                    <ArrowUpIcon className="size-4" />
                                </span>
                            </div>
                        </div>
                    </CardPanel>
                </Card>
                {!hero ? (
                    <div
                        aria-label="Supported integration services"
                        className="flex flex-wrap justify-center gap-2"
                    >
                        {INTEGRATE_STEP_SERVICE_PILLS.map((service) => (
                            <Badge key={service.id} variant="outline" size="lg">
                                {service.icon != null ? (
                                    <Icon
                                        icon={service.icon}
                                        originalImage={
                                            service.invertIcon !== true
                                        }
                                        size="16px"
                                    />
                                ) : (
                                    <span>{service.lettermark}</span>
                                )}
                                {service.label}
                            </Badge>
                        ))}
                    </div>
                ) : null}
            </div>
            {hero ? (
                <div
                    aria-label="Supported content types"
                    className="flex w-full max-w-210 flex-col gap-2.5 overflow-hidden mask-x-from-90% mask-x-to-100%"
                >
                    {[
                        HERO_SUPPORTED_CONTENT_PILLS.slice(0, 9),
                        HERO_SUPPORTED_CONTENT_PILLS.slice(9),
                    ].map((pills, row) => (
                        <LoopingTrack
                            key={row}
                            className="flex w-max"
                            axis="x"
                            from={row === 0 ? '0%' : '-50%'}
                            to={row === 0 ? '-50%' : '0%'}
                            durationS={48}
                            paused={!isCurrentlyVisible}
                        >
                            {[0, 1].map((copy) => (
                                <div
                                    key={copy}
                                    aria-hidden={copy === 1 || undefined}
                                    className="flex shrink-0 items-center gap-2.5 pe-2.5"
                                >
                                    {pills.map((pill) => (
                                        <Badge
                                            key={pill.id}
                                            variant="outline"
                                            size="lg"
                                            aria-disabled={
                                                pill.isDisabled || undefined
                                            }
                                            className="shrink-0"
                                        >
                                            {pill.icon ? (
                                                <SourceIcon
                                                    icon={pill.icon}
                                                    originalImage={
                                                        pill.useOriginalImage ===
                                                        true
                                                    }
                                                    size="14px"
                                                />
                                            ) : null}
                                            {pill.label}
                                        </Badge>
                                    ))}
                                </div>
                            ))}
                        </LoopingTrack>
                    ))}
                </div>
            ) : null}
        </div>
    )
}
