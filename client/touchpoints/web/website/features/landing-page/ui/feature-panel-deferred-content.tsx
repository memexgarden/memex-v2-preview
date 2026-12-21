import type { FC, ReactNode } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Card } from '@/features/core/ui/coss/card'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import { ResolvedImage } from '@/features/image-support/ui/resolved-image'
import type { AnnotatePreviewMode, SummarizePreviewMode } from './content'
import type { DeviceMockKind } from './layout'
import {
    ANNOTATE_PDF_MOBILE_PREVIEW_IMAGE_URL,
    ANNOTATE_PDF_PREVIEW_IMAGE_URL,
    ANNOTATE_PDF_TABLET_PREVIEW_IMAGE_URL,
    ANNOTATE_WEB_MOBILE_PREVIEW_IMAGE_URL,
    ANNOTATE_WEB_PREVIEW_IMAGE_URL,
    ANNOTATE_WEB_TABLET_PREVIEW_IMAGE_URL,
    ANNOTATE_YOUTUBE_PREVIEW_IMAGE_URL,
} from './preview-image-urls'
import {
    TypingAnimationLogic,
    type TypingAnimationLogicDependencies,
} from './typing-animation-logic'

const AnnotateWebPlaceholder: FC<{
    deviceKind: DeviceMockKind
}> = ({ deviceKind }) => (
    <ResolvedImage
        src={
            deviceKind === 'phone'
                ? ANNOTATE_WEB_MOBILE_PREVIEW_IMAGE_URL
                : deviceKind === 'tablet'
                  ? ANNOTATE_WEB_TABLET_PREVIEW_IMAGE_URL
                  : ANNOTATE_WEB_PREVIEW_IMAGE_URL
        }
        component="img"
        loading="lazy"
        decoding="async"
        className="block size-full object-cover object-top"
        alt=""
        draggable={false}
    />
)

const AnnotateYouTubePlaceholder: FC<{
    deviceKind: DeviceMockKind
}> = ({ deviceKind }) => (
    <div
        className={cn(
            'grid size-full content-start gap-2 overflow-hidden p-2',
            deviceKind === 'laptop' && 'grid-cols-4',
        )}
    >
        <div
            className={cn(
                'flex min-w-0 flex-col gap-2',
                deviceKind === 'laptop' && 'col-span-3',
            )}
        >
            <ResolvedImage
                src={ANNOTATE_YOUTUBE_PREVIEW_IMAGE_URL}
                component="img"
                loading="lazy"
                decoding="async"
                className="block aspect-video w-full object-cover"
                alt=""
                draggable={false}
            />
            <h4 className="truncate font-semibold text-foreground text-sm">
                Jensen Huang – Will Nvidia’s moat persist?
            </h4>
            <Skeleton className="h-2 w-1/2" />
            <Skeleton className="h-2 w-4/5" />
        </div>
        {deviceKind === 'laptop' ? (
            <div aria-hidden="true" className="grid gap-1.5">
                {Array.from({ length: 5 }, (_, index) => (
                    <Skeleton key={index} className="aspect-video w-full" />
                ))}
            </div>
        ) : null}
    </div>
)

const AnnotatePdfPlaceholder: FC<{
    deviceKind: DeviceMockKind
}> = ({ deviceKind }) => (
    <ResolvedImage
        src={
            deviceKind === 'phone'
                ? ANNOTATE_PDF_MOBILE_PREVIEW_IMAGE_URL
                : deviceKind === 'tablet'
                  ? ANNOTATE_PDF_TABLET_PREVIEW_IMAGE_URL
                  : ANNOTATE_PDF_PREVIEW_IMAGE_URL
        }
        component="img"
        loading="lazy"
        decoding="async"
        className="block size-full object-contain object-top"
        alt=""
        draggable={false}
    />
)

const AnnotateContentRenderer: FC<{
    mode: AnnotatePreviewMode
    deviceKind?: DeviceMockKind
}> = ({ mode, deviceKind = 'laptop' }) => {
    let content: ReactNode = <AnnotateWebPlaceholder deviceKind={deviceKind} />
    if (mode === 'youtube') {
        content = <AnnotateYouTubePlaceholder deviceKind={deviceKind} />
    } else if (mode === 'pdf') {
        content = <AnnotatePdfPlaceholder deviceKind={deviceKind} />
    }
    return (
        <div className="relative flex size-full flex-col overflow-hidden">
            {deviceKind === 'laptop' ? (
                <div
                    aria-hidden="true"
                    className="flex h-6.5 shrink-0 items-center gap-1 border-b px-2"
                >
                    <span className="size-1.5 rounded-full bg-muted-foreground" />
                    <span className="size-1.5 rounded-full bg-muted-foreground" />
                    <span className="size-1.5 rounded-full bg-muted-foreground" />
                </div>
            ) : null}
            <div className="relative min-h-0 flex-1 overflow-hidden">
                <div
                    key={`${deviceKind}:${mode}`}
                    className="absolute inset-0 flex"
                >
                    {content}
                </div>
            </div>
        </div>
    )
}

export const AnnotateDeviceFrames: FC<{
    mode: AnnotatePreviewMode
}> = ({ mode }) => (
    <>
        <div className="absolute right-12 bottom-10 z-3 aspect-16/10 w-4/5 max-w-175 max-lg:right-0 max-lg:w-3/4 max-sm:inset-x-0 max-sm:top-0 max-sm:bottom-auto max-sm:w-full">
            <Card className="size-full overflow-hidden">
                <AnnotateContentRenderer mode={mode} deviceKind="laptop" />
            </Card>
        </div>
        <div className="absolute right-4 bottom-4 z-4 aspect-1/2 w-1/4 max-w-37.5 max-lg:right-0 max-sm:right-2 max-sm:bottom-0 max-sm:w-1/5">
            <Card className="size-full overflow-hidden">
                <AnnotateContentRenderer mode={mode} deviceKind="phone" />
            </Card>
        </div>
    </>
)

const getSummarizePreviewImageUrl = (mode: SummarizePreviewMode) => {
    if (mode === 'videos') {
        return ANNOTATE_YOUTUBE_PREVIEW_IMAGE_URL
    }
    if (mode === 'pdf') {
        return ANNOTATE_PDF_PREVIEW_IMAGE_URL
    }
    return ANNOTATE_WEB_PREVIEW_IMAGE_URL
}

export const SummarizePreviewImage: FC<{
    mode: SummarizePreviewMode
}> = ({ mode }) => (
    <div
        key={mode}
        aria-live="off"
        className="absolute inset-0 overflow-hidden"
    >
        <ResolvedImage
            src={getSummarizePreviewImageUrl(mode)}
            component="img"
            loading="lazy"
            decoding="async"
            className="block size-full object-cover"
            alt=""
            draggable={false}
        />
    </div>
)

export const DeferredTypingText: FC<{
    prompts: TypingAnimationLogicDependencies['prompts']
    options: NonNullable<TypingAnimationLogicDependencies['options']>
    preserveWhitespace?: boolean
}> = ({ prompts, options, preserveWhitespace = false }) => {
    const typingInputs: TypingAnimationLogicDependencies = {
        prompts,
        options,
    }
    const { logic, state } = useLogic({
        LogicClass: TypingAnimationLogic,
        deps: {},
        inputs: typingInputs,
    })
    const displayedText = logic.getDisplayedText(state, prompts)
    const cursor = (
        <span
            aria-hidden="true"
            className={cn(
                'ms-0.5 inline-block h-lh w-0.5 bg-foreground align-bottom',
                options.isActive && 'animate-pulse',
            )}
        />
    )
    if (preserveWhitespace) {
        return (
            <>
                <span className="whitespace-pre-wrap">{displayedText}</span>
                {cursor}
            </>
        )
    }
    return (
        <span className="text-base">
            {displayedText}
            {cursor}
        </span>
    )
}
