import { Empty } from '@/features/core/ui/coss/empty'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { useLogic } from '@/features/core/logic/use-logic'
import { YouTubeInjection } from '@/ui-scripts/ui-capabilities'
import {
    WebDocumentRendererLogic,
    type WebDocumentRendererProps,
} from './logic'

export { buildWebViewerSrcDoc } from './viewer-document-html'

export const WebDocumentRenderer = (props: WebDocumentRendererProps) => {
    const { logic, state } = useLogic({
        LogicClass: WebDocumentRendererLogic,
        deps: {},
        inputs: {
            context: props.context,
            resolvedDocument: props.resolvedDocument,
            onDocumentRendered: props.onDocumentRendered,
        },
    })
    // A destructured callback ref keeps React Compiler from treating `logic` as a ref.
    const { setIframeElement, inlineDocumentRef } = logic

    const liveProxyFrameUrl = logic.getLiveProxyFrameUrl(
        props.resolvedDocument,
        state,
    )
    const documentTitle = logic.getDocumentTitle(props.resolvedDocument)
    const srcDoc = logic.getSrcDoc(props.resolvedDocument, state)
    const inlineDocumentHtml = logic.getInlineDocumentHtml(
        props.resolvedDocument,
        state,
    )

    if (liveProxyFrameUrl || srcDoc) {
        return (
            <div
                className={cn(
                    'min-h-full h-full overflow-hidden bg-background',
                )}
            >
                <iframe
                    key={state.frameId}
                    src={liveProxyFrameUrl ?? undefined}
                    srcDoc={
                        liveProxyFrameUrl ? undefined : (srcDoc ?? undefined)
                    }
                    title={documentTitle}
                    aria-label="Document content"
                    loading="eager"
                    // Both live proxy and saved copies run only in an opaque origin
                    // with the page helper over the scoped postMessage bridge.
                    sandbox="allow-popups allow-scripts"
                    onLoad={logic.onIframeLoad}
                    ref={setIframeElement}
                    className={cn('w-full h-full border-0 bg-background')}
                />
            </div>
        )
    }

    if (inlineDocumentHtml) {
        return (
            <>
                <div
                    dangerouslySetInnerHTML={{
                        __html: inlineDocumentHtml,
                    }}
                    ref={inlineDocumentRef}
                    className={cn(
                        'min-h-full h-full overflow-auto bg-background text-foreground',
                    )}
                />
                {state.isYoutubeInjectionReady ? (
                    <YouTubeInjection initialToolMode={props.toolMode} />
                ) : null}
            </>
        )
    }

    return (
        <Empty role="status" className="h-full min-h-full">
            Saved HTML is not available for this page.
        </Empty>
    )
}
