import { useRef, type FC, type HTMLAttributes } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Button } from '@/features/core/ui/coss/button'
import { Badge } from '@/features/core/ui/coss/badge'
import { Card, CardPanel } from '@/features/core/ui/coss/card'
import { ResolvedImage } from '@/features/image-support/ui/resolved-image'
import { LoopingTrack } from '../../landing-page-shared/ui/looping-track'
import { useInView } from '../../landing-page-shared/ui/view-hooks'
import {
    LANDING_PAGE_AUTO_TAGGING_PROMPTS,
    type AnnotatePreviewMode,
    type SummarizePreviewMode,
} from './content'
import {
    BELOW_FOLD_PRELOAD_MARGIN,
    DeferredPreviewLoadError,
    DeferredTypingPrompt,
    lazyFeaturePanelDeferredContent,
    useDeferredFeaturePreview,
} from './deferred-feature-preview'
import { createLazyUIModule } from '@/ui-scripts/lazy-ui-modules'
import { SAVE_FEATURE_PREVIEW_IMAGE_URL } from './preview-image-urls'

export { IntegrationTypingPreview } from './integration-typing-preview'

type AutoTagThumbnailMarqueeContentModule =
    typeof import('./auto-tag-thumbnail-marquee-content')

const lazyAutoTagThumbnailMarqueeContent =
    createLazyUIModule<AutoTagThumbnailMarqueeContentModule>(
        'landing-page/ui/auto-tag-thumbnail-marquee-content.tsx',
        () => import('./auto-tag-thumbnail-marquee-content'),
    )

const SUMMARIZE_FLOATING_PROMPTS = [
    { label: 'Key Points' },
    { label: 'Explain me like I am 5' },
    { label: 'Translate' },
    { label: 'Counter Arguments' },
    { label: 'Actionable Items' },
    { label: 'Key Dates' },
] as const

export const SaveFeaturePreview: FC<{
    hasRevealed: boolean
    scrollViewportElement: HTMLDivElement | null
    onRevealComplete: () => void
    onOpenDemo: () => void
}> = ({ hasRevealed, scrollViewportElement, onRevealComplete, onOpenDemo }) => {
    const previewRef = useRef<HTMLDivElement | null>(null)
    // Save sits immediately below the hero, so observe without positive rootMargin.
    const isNearOrInView = useInView(previewRef, {
        root: scrollViewportElement,
        amount: 0.01,
        once: true,
    })
    const shouldRenderImage = hasRevealed || isNearOrInView
    return (
        <div
            ref={previewRef}
            onTransitionEnd={(event) => {
                if (
                    event.target === event.currentTarget &&
                    event.propertyName === 'opacity' &&
                    hasRevealed
                ) {
                    onRevealComplete()
                }
            }}
            className={cn(
                'relative -me-24 aspect-8/5 transition duration-1000 ease-out max-lg:me-0 motion-reduce:transition-opacity',
                !hasRevealed &&
                    'translate-x-32 translate-y-3 -rotate-2 scale-94 opacity-0 motion-reduce:translate-0 motion-reduce:rotate-0 motion-reduce:scale-100',
            )}
        >
            <Card className="size-full overflow-hidden">
                {shouldRenderImage ? (
                    <ResolvedImage
                        src={SAVE_FEATURE_PREVIEW_IMAGE_URL}
                        component="img"
                        loading="lazy"
                        decoding="async"
                        className="absolute inset-0 z-0 size-full object-cover object-left-top"
                        alt=""
                        draggable={false}
                    />
                ) : null}
                <Button
                    variant="link"
                    onClick={onOpenDemo}
                    aria-label="Open the Memex dashboard demo"
                    className="absolute inset-0 z-1 size-full sm:h-full"
                />
            </Card>
        </div>
    )
}

const DeferredAnnotateDevices: FC<{
    mode: AnnotatePreviewMode
}> = ({ mode }) => {
    const { module, loadError, retry } = useDeferredFeaturePreview(
        lazyFeaturePanelDeferredContent,
        'Failed to load annotate preview',
    )
    if (module == null) {
        return loadError == null ? null : (
            <div className="flex size-full items-center justify-center p-4">
                <DeferredPreviewLoadError
                    message={loadError}
                    onRetry={retry}
                    className="max-w-sm"
                />
            </div>
        )
    }
    const { AnnotateDeviceFrames } = module
    return <AnnotateDeviceFrames mode={mode} />
}

export function AnnotateDeviceShowcase({
    mode,
    scrollViewportElement,
    ...rest
}: Omit<HTMLAttributes<HTMLDivElement>, 'children'> & {
    mode: AnnotatePreviewMode
    scrollViewportElement: HTMLDivElement | null
}) {
    const stageRef = useRef<HTMLDivElement | null>(null)
    const shouldRenderDevices = useInView(stageRef, {
        root: scrollViewportElement,
        margin: BELOW_FOLD_PRELOAD_MARGIN,
        once: true,
    })
    return (
        <div
            {...rest}
            className="relative mx-auto aspect-2/1 w-full max-w-245 max-sm:aspect-video"
        >
            <div ref={stageRef} className="relative size-full">
                {shouldRenderDevices ? (
                    <DeferredAnnotateDevices mode={mode} />
                ) : null}
            </div>
        </div>
    )
}

const DeferredSummarizeImage: FC<{
    mode: SummarizePreviewMode
}> = ({ mode }) => {
    const { module, loadError, retry } = useDeferredFeaturePreview(
        lazyFeaturePanelDeferredContent,
        'Failed to load summarize preview',
    )
    if (module == null) {
        return loadError == null ? null : (
            <div className="flex size-full items-center justify-center p-4">
                <DeferredPreviewLoadError
                    message={loadError}
                    onRetry={retry}
                    className="max-w-sm"
                />
            </div>
        )
    }
    const { SummarizePreviewImage } = module
    return <SummarizePreviewImage mode={mode} />
}

export const SummarizeContentRenderer: FC<{
    mode: SummarizePreviewMode
    scrollViewportElement: HTMLDivElement | null
}> = ({ mode, scrollViewportElement }) => {
    const containerRef = useRef<HTMLDivElement | null>(null)
    const shouldLoadMedia = useInView(containerRef, {
        root: scrollViewportElement,
        margin: BELOW_FOLD_PRELOAD_MARGIN,
        once: true,
    })
    const isVisible = useInView(containerRef, {
        root: scrollViewportElement,
    })
    return (
        <div
            ref={containerRef}
            data-summarize-preview-mode={mode}
            className="relative flex w-full flex-col items-center gap-3"
        >
            <Card
                data-summarize-content-image="horizontal"
                className="relative aspect-video w-full max-w-140 overflow-hidden"
            >
                {shouldLoadMedia ? (
                    <DeferredSummarizeImage mode={mode} />
                ) : null}
            </Card>
            <div
                aria-label="Summarize prompt examples"
                className="pointer-events-none z-6 w-full overflow-hidden mask-x-from-80% mask-x-to-100% sm:absolute sm:inset-x-0 sm:bottom-1/5"
            >
                <LoopingTrack
                    className="flex w-max"
                    axis="x"
                    from="0%"
                    to="-50%"
                    durationS={26}
                    paused={!isVisible}
                >
                    {[0, 1].map((copy) => (
                        <div
                            key={copy}
                            aria-hidden={copy === 1 || undefined}
                            className="flex shrink-0 items-center gap-2 pe-2"
                        >
                            {SUMMARIZE_FLOATING_PROMPTS.map((prompt) => (
                                <Badge
                                    key={prompt.label}
                                    size="lg"
                                    data-summarize-floating-prompt={
                                        prompt.label
                                    }
                                >
                                    {prompt.label}
                                </Badge>
                            ))}
                        </div>
                    ))}
                </LoopingTrack>
            </div>
        </div>
    )
}

export function AutoTagPromptPreview({
    scrollViewportElement,
}: {
    scrollViewportElement: HTMLDivElement | null
}) {
    const previewRef = useRef<HTMLDivElement | null>(null)
    const shouldLoadTyping = useInView(previewRef, {
        root: scrollViewportElement,
        margin: BELOW_FOLD_PRELOAD_MARGIN,
        once: true,
    })
    const isCurrentlyVisible = useInView(previewRef, {
        root: scrollViewportElement,
        amount: 0.35,
    })
    return (
        <div
            ref={previewRef}
            aria-label="Auto-tagging prompt preview"
            className="mt-2 w-full max-w-md"
        >
            <Card>
                <CardPanel className="text-left">
                    <div className="truncate text-foreground">
                        {shouldLoadTyping ? (
                            <DeferredTypingPrompt
                                prompts={LANDING_PAGE_AUTO_TAGGING_PROMPTS}
                                options={{
                                    typingDelayMs: 28,
                                    deletingDelayMs: 12,
                                    holdDelayMs: 2800,
                                    startDelayMs: 260,
                                    isActive: isCurrentlyVisible,
                                    loop: true,
                                    pauseWhenHidden: true,
                                }}
                            />
                        ) : (
                            <span className="text-base">
                                <span
                                    aria-hidden="true"
                                    className="ms-0.5 inline-block h-lh w-0.5 bg-foreground align-bottom"
                                />
                            </span>
                        )}
                    </div>
                </CardPanel>
            </Card>
        </div>
    )
}

const DeferredAutoTagThumbnailColumns: FC<{
    isVisible: boolean
}> = ({ isVisible }) => {
    const { module, loadError, retry } = useDeferredFeaturePreview(
        lazyAutoTagThumbnailMarqueeContent,
        'Failed to load auto-tag preview',
    )
    if (module == null) {
        return loadError == null ? null : (
            <div className="col-span-3 flex size-full items-center justify-center p-4">
                <DeferredPreviewLoadError
                    message={loadError}
                    onRetry={retry}
                    className="max-w-sm"
                />
            </div>
        )
    }
    const { AutoTagThumbnailMarqueeContent } = module
    return <AutoTagThumbnailMarqueeContent isVisible={isVisible} />
}

export function AutoTagThumbnailMarquee({
    scrollViewportElement,
}: {
    scrollViewportElement: HTMLDivElement | null
}) {
    const marqueeRef = useRef<HTMLDivElement | null>(null)
    const shouldLoadMarquee = useInView(marqueeRef, {
        root: scrollViewportElement,
        margin: BELOW_FOLD_PRELOAD_MARGIN,
        once: true,
    })
    const isVisible = useInView(marqueeRef, {
        root: scrollViewportElement,
    })
    return (
        <div
            ref={marqueeRef}
            aria-label="Saved items with their auto-tags"
            className="grid size-full max-h-155 max-w-180 grid-cols-3 gap-4 overflow-hidden px-4 mask-y-from-75% mask-y-to-100% max-sm:gap-2"
        >
            {shouldLoadMarquee ? (
                <DeferredAutoTagThumbnailColumns isVisible={isVisible} />
            ) : null}
        </div>
    )
}
