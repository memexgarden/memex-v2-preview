import type { Content } from '@tiptap/core'
import { useContext } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { useLogic } from '@/features/core/logic/use-logic'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { MemexContentEntityResolver } from '../content-entity-resolver'
import {
    DepthContext,
    ExternalReferenceCountersContext,
    MemexContentEntityResolverContext,
    MemexEditorContext,
    MemexEditorRuntimeContext,
    type MemexReferenceActivation,
} from './contexts'
import { getMemexEditorWrapperClassName } from '../editor-wrapper-class-name'
import { getSearchHighlightPattern } from '../extensions/search-highlight-extension'
import { MemexStaticContentLogic } from './memex-static-content-logic'
import { StaticDocumentContent } from './static-document-content'

export type MemexStaticContentProps = {
    runtime: ExtUIContextType
    content: Content
    editorId: string
    context?: 'notes' | 'agent-chat'
    type?: 'user' | 'assistant'
    className?: string
    highlightQuery?: string
    referenceResolutionState?: 'loading' | 'settled'
    assetUserId?: string
    currentContentEntityId?: string
    contentEntityResolver?: MemexContentEntityResolver
    onReferenceActivate?: (params: MemexReferenceActivation) => boolean | void
}

/**
 * A Memex document shown without an editor, for content nobody edits in
 * place. It renders the DOM, styles and reference pills of a read-only
 * `MemexEditorWithRuntime`, but builds no ProseMirror view, so it mounts in a
 * fraction of the time.
 */
export const MemexStaticContent = (props: MemexStaticContentProps) => {
    const inheritedContentEntityResolver = useContext(
        MemexContentEntityResolverContext,
    )
    const contentEntityResolver =
        props.contentEntityResolver ??
        inheritedContentEntityResolver ??
        undefined
    const type = props.type ?? 'user'
    const { logic, state } = useLogic({
        LogicClass: MemexStaticContentLogic,
        deps: {
            globalLogic: props.runtime.globalLogic,
            services: props.runtime.services,
        },
        inputs: {
            content: props.content,
            context: props.context,
            type,
            referenceResolutionState: props.referenceResolutionState,
            assetUserId: props.assetUserId,
            contentEntityResolver,
        },
    })
    const highlightPattern = getSearchHighlightPattern({
        query: props.highlightQuery,
        literal: props.context === 'agent-chat',
    })
    const renderNestedContent = ({
        content,
        selectorId,
        highlightQuery,
    }: {
        content: Content
        selectorId?: string
        highlightQuery?: string
    }) => (
        <MemexStaticContent
            runtime={props.runtime}
            contentEntityResolver={contentEntityResolver}
            content={content}
            type="assistant"
            className="p-0 min-h-0"
            editorId={`highlight-${selectorId}`}
            highlightQuery={highlightQuery}
            onReferenceActivate={props.onReferenceActivate}
            referenceResolutionState={props.referenceResolutionState}
            currentContentEntityId={props.currentContentEntityId}
        />
    )
    return (
        <MemexContentEntityResolverContext.Provider
            value={contentEntityResolver ?? null}
        >
            <MemexEditorRuntimeContext.Provider value={props.runtime}>
                <MemexEditorContext.Provider
                    value={{
                        assetUserId: props.assetUserId,
                        currentContentEntityId: props.currentContentEntityId,
                        editorContext: props.context,
                        highlightQuery: props.highlightQuery,
                        onReferenceActivate: props.onReferenceActivate,
                        referenceResolutionState:
                            props.referenceResolutionState,
                        renderNestedContent,
                    }}
                >
                    <ExternalReferenceCountersContext.Provider
                        value={undefined}
                    >
                        <DepthContext.Provider value={0}>
                            <div
                                // An arrow: a Logic method as `ref` makes React Compiler treat the Logic as a ref and skip this component.
                                ref={(element) => logic.setRootElement(element)}
                                data-editor-id={props.editorId}
                                className={getMemexEditorWrapperClassName({
                                    context: props.context,
                                    editable: false,
                                    type,
                                    isInitialDisplayReady: true,
                                })}
                            >
                                <div
                                    className={
                                        props.context === 'agent-chat'
                                            ? 'col-start-1 row-start-1 min-w-0'
                                            : undefined
                                    }
                                >
                                    {/* The editor's document element as a read-only editor renders it, which the wrapper's styles select. */}
                                    <div
                                        contentEditable={false}
                                        className={cn(
                                            'tiptap ProseMirror memex-editor',
                                            props.context === 'agent-chat' &&
                                                'composer-tiptap',
                                            props.className,
                                            type,
                                        )}
                                        translate="no"
                                    >
                                        <StaticDocumentContent
                                            document={state.document}
                                            highlight={
                                                highlightPattern == null
                                                    ? null
                                                    : {
                                                          pattern:
                                                              highlightPattern,
                                                          literal:
                                                              props.context ===
                                                              'agent-chat',
                                                      }
                                            }
                                        />
                                    </div>
                                </div>
                            </div>
                        </DepthContext.Provider>
                    </ExternalReferenceCountersContext.Provider>
                </MemexEditorContext.Provider>
            </MemexEditorRuntimeContext.Provider>
        </MemexContentEntityResolverContext.Provider>
    )
}
