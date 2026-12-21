import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import {
    Avatar,
    AvatarFallback,
    AvatarImage,
} from '@/features/core/ui/coss/avatar'
import { Button } from '@/features/core/ui/coss/button'
import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { Separator } from '@/features/core/ui/coss/separator'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { FC } from 'react'

import type { YoutubeVideoLikeContentEntity } from '@app/common/features/page-interactions/types'
import { CachedImage } from '@/features/search/ui/content-types/image'
import { YouTubeInjection } from '@/ui-scripts/ui-capabilities'
import type { ViewerBackendRenderProps } from '../../../types'
import type { YoutubeViewerDocument } from '../resolve'
import { useLogic } from '@/features/core/logic/use-logic'
import { YoutubeDocumentRendererLogic } from '../renderer-logic'

type YoutubeDocumentRendererProps = ViewerBackendRenderProps<
    YoutubeVideoLikeContentEntity,
    YoutubeViewerDocument
>

function buildYoutubeEmbedUrl(videoId: string): string {
    const url = new URL(
        `https://www.youtube.com/embed/${encodeURIComponent(videoId)}`,
    )
    url.searchParams.set('enablejsapi', '1')
    url.searchParams.set('playsinline', '1')
    url.searchParams.set('rel', '0')
    url.searchParams.set('modestbranding', '1')
    if (typeof window !== 'undefined') {
        url.searchParams.set('origin', window.location.origin)
    }
    return url.toString()
}

export const YoutubeDocumentRenderer: FC<YoutubeDocumentRendererProps> = ({
    context,
    resolvedDocument,
    onDocumentRendered,
    toolMode,
    mobileYoutubeReader,
}) => {
    const {
        logic,
        state: { actionBarMountPoint, channel, summary, seekFailed },
    } = useLogic({
        LogicClass: YoutubeDocumentRendererLogic,
        deps: {},
        inputs: {
            context,
            entity: resolvedDocument.entity,
            videoId: resolvedDocument.document.videoId,
            documentKey: `${resolvedDocument.document.videoId}:${resolvedDocument.sourceUrl}`,
            onDocumentRendered,
        },
    })
    const { setActionBarMountPoint } = logic
    const embedUrl = buildYoutubeEmbedUrl(resolvedDocument.document.videoId)
    const bridgeContext = logic.bridge.context
    const actionBarInitialToolMode =
        toolMode === 'transcript' ? toolMode : undefined

    return (
        <div
            className={cn(
                'w-full box-border',
                mobileYoutubeReader
                    ? 'flex h-full min-h-0 flex-col'
                    : 'mx-auto min-h-full max-w-6xl p-4',
            )}
        >
            <figure className="w-full shrink-0">
                <div className={cn('relative w-full aspect-video')}>
                    {/* oxlint-disable-next-line react/iframe-missing-sandbox -- a cross-origin YouTube embed needs allow-scripts together with allow-same-origin, which the rule does not accept */}
                    <iframe
                        className="absolute inset-0 w-full h-full border-0"
                        title="YouTube video"
                        src={embedUrl}
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                        allowFullScreen
                    />
                </div>
            </figure>
            <div ref={setActionBarMountPoint} className="w-full shrink-0" />
            {mobileYoutubeReader && (
                <>
                    <Separator />
                    <ScrollArea
                        className="min-h-0 flex-1"
                        overscrollContain
                        scrollFade
                    >
                        <div className="px-4 pt-4">
                            <h2 className="text-base font-semibold">
                                {resolvedDocument.entity.title}
                            </h2>
                            {channel && (
                                <div className="mt-2 flex items-center gap-2">
                                    <Avatar>
                                        <CachedImage
                                            src={channel.avatarUrl}
                                            fallbackSrcs={
                                                channel.avatarFallbackUrls
                                            }
                                            component={AvatarImage}
                                            alt=""
                                            bgModules={context.bgModules}
                                        />
                                        <AvatarFallback aria-hidden>
                                            {channel.initial}
                                        </AvatarFallback>
                                    </Avatar>
                                    <p className="min-w-0 text-base text-muted-foreground">
                                        {channel.title}
                                    </p>
                                </div>
                            )}
                            {summary && (
                                <p className="mt-4 whitespace-pre-wrap text-base leading-relaxed">
                                    {summary.map(({ text, seconds }, index) =>
                                        seconds == null ? (
                                            text
                                        ) : (
                                            <Button
                                                key={index}
                                                variant="link"
                                                size="sm"
                                                aria-label={`Jump to ${text}`}
                                                onClick={() =>
                                                    logic.seekToReference(
                                                        seconds,
                                                    )
                                                }
                                            >
                                                {text}
                                            </Button>
                                        ),
                                    )}
                                </p>
                            )}
                            {seekFailed && (
                                <Alert variant="error" className="mt-4">
                                    <AlertDescription>
                                        Couldn’t jump to that timestamp. Try
                                        again.
                                    </AlertDescription>
                                </Alert>
                            )}
                            <div
                                aria-hidden
                                className="h-21 mb-(--memex-native-safe-area-inset-bottom,env(safe-area-inset-bottom,0px))"
                            />
                        </div>
                    </ScrollArea>
                </>
            )}
            {actionBarMountPoint != null ? (
                <YouTubeInjection
                    compactReader={mobileYoutubeReader}
                    contextOverride={bridgeContext as never}
                    initialToolMode={actionBarInitialToolMode}
                    viewerActionBarMountPoint={actionBarMountPoint}
                    viewerSourceUrl={resolvedDocument.sourceUrl}
                />
            ) : null}
        </div>
    )
}
