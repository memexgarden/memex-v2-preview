// Shared editor typography and chat geometry are ported from T3 Code 7ddc81d6,
// apps/web/src/index.css and ComposerPromptEditorTiptap.tsx; the parent owns its shell.
// Copyright (c) 2026 T3 Tools Inc., MIT; see ../agent-chat/ui/t3code.LICENSE.
import { forwardRef, useContext, useEffect, useImperativeHandle } from 'react'
import type { Content } from '@tiptap/react'
import { useLogic } from '@/features/core/logic/use-logic'
import { type MemexEditorLogicProps, MemexEditorLogic } from '../logic'
import { useEditor, EditorContent } from '@tiptap/react'
import type { MemexEditorProps, MemexEditorRef } from '../types'
import { useUIContext } from '@/ui-scripts/context-provider'
import type { ExtUIContextType } from '@/ui-scripts/types'
import {
    DepthContext,
    ExternalReferenceCountersContext,
    MemexEditorContext,
    MemexEditorRuntimeContext,
} from './contexts'
import { MemexContentEntityResolverContext } from './contexts'
import { MentionPopup, TagPickerPopup } from '../suggestion-popups'
import { getMemexEditorWrapperClassName } from '../editor-wrapper-class-name'
import { RetainedEditorDocumentLogic } from './retained-editor-document-logic'
export {
    MemexReferenceChip,
    type MemexReferenceChipProps,
} from './reference-chip'
export {
    getMemexReferenceChipKind,
    MemexReferenceChipView,
    type MemexReferenceChipKind,
    type MemexReferenceChipState,
    type MemexReferenceChipViewProps,
} from './reference-chip-view'
export { getSearchHighlightPattern } from '../extensions/search-highlight-extension'
export type {
    ExternalReferenceSearchRequest,
    MemexEditorProps,
    MemexEditorRef,
} from '../types'

export interface MemexEditorWithRuntimeProps extends MemexEditorProps {
    runtime: ExtUIContextType
}
////////////////////////////////////////////////////
// MAIN EDITOR COMPONENT
////////////////////////////////////////////////////

export const MemexEditorWithRuntime = forwardRef<
    MemexEditorRef,
    MemexEditorWithRuntimeProps
>((props, ref) => {
    const inheritedContentEntityResolver = useContext(
        MemexContentEntityResolverContext,
    )
    const { runtime } = props
    // Only the fields the Logic reads. Spreading the runtime would copy a
    // snapshot of its live `globalState` getter into the inputs.
    const logicInputs: MemexEditorLogicProps = {
        events: runtime.events,
        commandActions: {
            addContentEntitiesToCache: (entities) =>
                runtime.globalLogic.addContentEntitiesToCache(entities),
            setActiveEditorId: (editorId) =>
                runtime.globalLogic.setActiveEditorId(editorId),
        },
        onConfirm: props.onConfirm,
        onCancel: props.onCancel,
        content: props.content,
        editorId: props.editorId,
        type: props.type,
        editable: props.editable ?? true,
        onFocus: props.onFocus,
        onEditorReady: props.onEditorReady,
        contentEntityResolver:
            props.contentEntityResolver ??
            inheritedContentEntityResolver ??
            undefined,
        onContentChanged: props.onContentChanged,
        onKeyDown: props.onKeyDown,
        focusWhenReady: props.focusWhenReady,
        keepOtherFocus: props.keepOtherFocus,
        placeholder: props.placeholder,
        showPlaceholderWhenReadOnly: props.showPlaceholderWhenReadOnly,
        className: props.className,
        context: props.context,
        currentContentEntityId: props.currentContentEntityId,
        editorState: props.editorState,
        isStreaming: props.isStreaming,
        highlightQuery: props.highlightQuery,
        referenceResolutionState: props.referenceResolutionState,
        assetUserId: props.assetUserId,
        onReferenceSearchStateChange: props.onReferenceSearchStateChange,
        onInitialDisplayReady: props.onInitialDisplayReady,
    }
    const { logic, state } = useLogic({
        LogicClass: MemexEditorLogic,
        deps: {
            services: runtime.services,
            globalLogic: runtime.globalLogic,
            bgModules: runtime.bgModules,
            storage: runtime.storage,
        },
        inputs: logicInputs,
    })
    const { logic: retainedDocumentLogic } = useLogic({
        LogicClass: RetainedEditorDocumentLogic,
        deps: { globalLogic: runtime.globalLogic },
        inputs: {
            editorId: props.editorId,
            content: props.content,
            currentContentEntityId: props.currentContentEntityId,
        },
    })
    // Effect: Tiptap editor instance, refreshed from the inputs after commit because Tiptap calls flushSync while it builds node views, which cannot run during React's commit.
    useEffect(() => logic.refreshEditorFromInputs())
    const editor = useEditor({
        ...logic.getEditorOptions(logicInputs),
        onBeforeCreate: retainedDocumentLogic.handleBeforeCreate,
    })
    useImperativeHandle(ref, () => logic.getEditorRef(), [logic])
    const contentEntityResolver =
        // oxlint-disable-next-line memex-logic/logic-render-reads -- created on the first call and the same object for the Logic's life, by design: the initial document's entities.
        logic.getInitialDocumentContentEntityResolver()
    const isInitialDisplayReady =
        state.isInitialCommandBootstrapComplete &&
        state.isInitialDocumentPaintReady
    const renderNestedContent = ({
        content,
        selectorId,
        highlightQuery,
    }: {
        content: Content
        selectorId?: string
        highlightQuery?: string
    }) => (
        <MemexEditorWithRuntime
            runtime={props.runtime}
            contentEntityResolver={contentEntityResolver}
            content={content}
            editable={false}
            type="assistant"
            className="p-0 min-h-0"
            editorId={`highlight-${selectorId}`}
            onConfirm={() => {}}
            onCancel={() => {}}
            highlightQuery={highlightQuery}
            onReferenceActivate={props.onReferenceActivate}
            referenceResolutionState={props.referenceResolutionState}
            currentContentEntityId={props.currentContentEntityId}
        />
    )
    if (!editor) return null
    return (
        <MemexContentEntityResolverContext.Provider
            value={contentEntityResolver}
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
                        value={props.externalReferenceCounters}
                    >
                        <DepthContext.Provider value={0}>
                            {
                                <div
                                    // An arrow: passing the Logic's method as `ref` makes React Compiler treat the Logic as a ref and skip this component. The compiler keeps the arrow stable per Logic.
                                    ref={(element) =>
                                        logic.setEditorWrapper(element)
                                    }
                                    data-editor-id={props.editorId}
                                    className={getMemexEditorWrapperClassName({
                                        context: props.context,
                                        editable: props.editable ?? true,
                                        editorState: props.editorState,
                                        type: props.type,
                                        isInitialDisplayReady,
                                    })}
                                >
                                    <>
                                        <EditorContent
                                            editor={editor}
                                            className={
                                                props.context === 'agent-chat'
                                                    ? 'col-start-1 row-start-1 min-w-0'
                                                    : undefined
                                            }
                                        />
                                        {state.mentionState?.isActive &&
                                            props.onReferenceSearchStateChange ==
                                                null && (
                                                <MentionPopup
                                                    editorInstanceId={
                                                        props.editorId
                                                    }
                                                    query={
                                                        state.mentionState.query
                                                    }
                                                    position={
                                                        state.mentionState
                                                            .position
                                                    }
                                                    onClose={
                                                        logic.closeMentionPopupAndEmit
                                                    }
                                                    onSelect={(entity) =>
                                                        logic.handleMentionSelect(
                                                            {
                                                                entity,
                                                            },
                                                        )
                                                    }
                                                />
                                            )}
                                        {state.tagPickerState?.isActive && (
                                            <TagPickerPopup
                                                TagPicker={
                                                    runtime.uiCapabilities
                                                        .editor.TagPicker
                                                }
                                                editorInstanceId={
                                                    props.editorId
                                                }
                                                position={
                                                    state.tagPickerState
                                                        .position
                                                }
                                                query={
                                                    state.tagPickerState.query
                                                }
                                                onSelect={
                                                    logic.handleTagPickerSelect
                                                }
                                                onClose={
                                                    logic.closeTagPickerPopupAndEmit
                                                }
                                            />
                                        )}
                                    </>
                                </div>
                            }
                        </DepthContext.Provider>
                    </ExternalReferenceCountersContext.Provider>
                </MemexEditorContext.Provider>
            </MemexEditorRuntimeContext.Provider>
        </MemexContentEntityResolverContext.Provider>
    )
})
export const MemexEditor = forwardRef<MemexEditorRef, MemexEditorProps>(
    (props, ref) => {
        const runtime = useUIContext()
        return <MemexEditorWithRuntime {...props} ref={ref} runtime={runtime} />
    },
)
MemexEditor.displayName = 'MemexEditor'
