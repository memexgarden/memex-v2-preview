import {
    countReferenceNodes,
    countRenderedReferenceNodes,
} from './reference-node-count'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { LatestRequest } from '@app/common/features/cancellation/latest-request'
import { type Content, type Editor, type JSONContent } from '@tiptap/react'
import { StarterKit } from '@tiptap/starter-kit'
import { Placeholder } from '@tiptap/extension-placeholder'
import { exitSuggestion } from '@tiptap/suggestion'
import { Mathematics } from './extensions/offscreen-mathematics-extension'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import type {
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { SearchChunkContext } from '@app/common/features/cloud-functions/services/types'
import type { ExtUIContextType, ExtUIEvent } from '@/ui-scripts/types'
import { NodeSelection, TextSelection } from 'prosemirror-state'
import {
    Fragment,
    Slice,
    type Node as ProseMirrorNode,
} from 'prosemirror-model'
import type { EditorView } from 'prosemirror-view'
import { getPublicImageUrl } from '@/utils/image-url'
import { emitErrorToContentScript } from '@/content-script/events'
import {
    buildReferenceRuntime,
    normalizeDocForStorage,
    toStorageReference,
    type MemexReferenceStorageAttrs,
} from './reference-utils'
import type { MemexContentEntityResolver } from './content-entity-resolver'
import { generateHTML } from '@tiptap/html'
import { scrollElementIntoLocalContainers } from '@/utils/focus-element-without-scroll'
import { hasFocusElsewhere } from '@/utils/has-focus-elsewhere'
import {
    getContentEntityIdentityIds,
    resolveContentEntityByAnyId,
    resolveCurrentContentEntity,
} from '@/ui-scripts/content-entity-cache'
import { decodeHTML } from '@app/common/utils/html-utils'
import {
    addVoiceProcessingPlaceholder,
    getVoiceProcessingPlaceholderPosition,
    getVoiceProcessingReplacementRange,
    removeVoiceProcessingPlaceholder,
    VoiceProcessingPlaceholderExtension,
} from './extensions/voice-processing-placeholder-extension'
import { StreamAnimationExtension } from './extensions/stream-animation-extension'
import { SearchHighlightExtension } from './extensions/search-highlight-extension'
import { InlineChipKeysExtension } from './extensions/inline-chip-keys-extension'
import {
    convertComposerCodeFenceOnEnter,
    exitComposerCodeBlockOnTrailingBlankLines,
    insertComposerIndentedCodeNewline,
    isComposerComposing,
    observeComposerSoftwareKeyboard,
} from './t3-composer-keyboard'
import { captureComposerAttachmentInsertion } from './t3-composer-attachment-insertion'
import {
    clipboardContainsReferences,
    compactComposerReferences,
    composerParagraphInsertion,
    convertEditorContentToRuntime,
    inlineChipInsertion,
    plainTextParagraphInsertion,
    readPastedPlainText,
    serializeComposerClipboardText,
} from './t3-composer-content'
import {
    COMPOSER_UNDO_GROUP_DELAY,
    ComposerUndoGroupingExtension,
    markAsClipboardEdit,
} from './t3-composer-undo-grouping'
import { TableKit } from '@tiptap/extension-table'
import { ParagraphTextAlignExtension } from './extensions/paragraph-text-align-extension'
import { BlockMention, InlineMention, InlineUser } from './ui/nodes'
import { MEMEX_KATEX_OPTIONS, MemexImage } from './document-extensions'
import {
    extractImageUrlFromElement,
    isDragFromMemexUi,
    MEMEX_IN_PAGE_UI_HOST_ID,
} from './drag-image-utils'
import {
    normalizeDroppedImageUrl,
    showUnsupportedImageDropError,
} from './dropped-image-utils'
import {
    executeEditorCommandRequest,
    type EditorCommandActions,
} from './editor-command-runner'
import { watchReferenceDisplaySources } from './reference-display-sources'
import type {
    EditorCommandRequest,
    EditorConfirmEditOptions,
    EditorOperation,
} from '@/features/dashboard/types'
import {
    createContentEntityResolverFromState,
    resolveContentEntityByAnyIdFromCache,
} from './content-entity-resolver'
import type { ExternalReferenceSearchRequest, MemexEditorRef } from './types'
import {
    mentionSuggestionPluginKey,
    tagPickerSuggestionPluginKey,
    createMentionSuggestionExtension,
    createTagPickerSuggestionExtension,
} from './suggestion-extensions'
import { trimEditorContent } from './trim-editor-content'

export type MemexEditorDependencies = Pick<
    ExtUIContextType,
    'services' | 'globalLogic' | 'bgModules' | 'storage'
>

/** The runtime fields other than `events` are read live from the deps. */
export interface MemexEditorLogicProps extends Pick<
    ExtUIContextType,
    'events'
> {
    commandActions: EditorCommandActions
    onConfirm: (options?: EditorConfirmEditOptions) => void
    onCancel: () => void
    content?: Content
    editorId: string
    type?: 'user' | 'assistant'
    editable?: boolean
    onFocus?: () => void
    onEditorReady?: (editor: Editor) => void
    contentEntityResolver?: MemexContentEntityResolver
    onContentChanged?: (content: JSONContent) => void
    onKeyDown?: (event: KeyboardEvent) => void
    /** Focuses the document once the editor is ready. */
    focusWhenReady?: boolean
    /** `focusWhenReady` only while nothing else on the page has focus. */
    keepOtherFocus?: boolean
    placeholder?: string
    showPlaceholderWhenReadOnly?: boolean
    className?: string
    context?: 'notes' | 'agent-chat'
    currentContentEntityId?: string
    editorState?: 'default' | 'search'
    isStreaming?: boolean
    highlightQuery?: string
    referenceResolutionState?: 'loading' | 'settled'
    assetUserId?: string
    onReferenceSearchStateChange?: (
        request: ExternalReferenceSearchRequest | null,
    ) => void
    onInitialDisplayReady?: () => void
}

type PopupState = {
    isActive: boolean
    query: string
    position: { x: number; y: number }
} | null

type EditorSelectionRange = {
    from: number
    to: number
}

export type AddMentionOptions = {
    replaceEmptyEditor?: boolean
    appendIfNotEditable?: boolean
}

interface MemexEditorState {
    bootstrapEditorState: TaskState
    bootstrapEditorError: string | null
    isEditorReady: boolean
    pendingEdits: boolean
    initialContent?: Content
    mentionState: PopupState
    tagPickerState: PopupState
    isInitialCommandBootstrapComplete: boolean
    isInitialDocumentPaintReady: boolean
}

type InitialEditorDocumentCommand = {
    command: EditorCommandRequest
    content: JSONContent
    contentEntities?: ContentEntity[]
    bootstrappedOperations: EditorOperation[]
}

function getInitialEditorDocumentCommand(params: {
    globalLogic: ExtUIContextType['globalLogic']
    editorId: string
}): InitialEditorDocumentCommand | null {
    const commands =
        params.globalLogic.getPendingEditorCommands?.(params.editorId) ?? []
    const command = commands[0]
    const contentOperation = command?.operations.find(
        (operation) => operation.type === 'setDocumentContent',
    )
    if (!command) return null
    if (contentOperation?.type === 'setDocumentContent') {
        return {
            command,
            content: contentOperation.content,
            contentEntities: contentOperation.contentEntities,
            bootstrappedOperations: [contentOperation],
        }
    }
    if (command.requireEmpty === true) return null
    const inserts = command.operations.filter(
        (operation) => operation.type === 'insertReference',
    )
    if (inserts.length === 0) return null
    const contentEntities = inserts
        .map((operation) => operation.contentEntity)
        .filter((entity): entity is ContentEntity => entity != null)
    return {
        command,
        content: {
            type: 'doc',
            content: [
                ...inserts.map((operation) => ({
                    type: 'memex-reference',
                    attrs: {
                        contentId: operation.contentEntityId,
                        tag_id: operation.tagId,
                        search_chunk_context: operation.searchChunkContext,
                    },
                })),
                { type: 'paragraph' },
            ],
        },
        contentEntities:
            contentEntities.length > 0 ? contentEntities : undefined,
        bootstrappedOperations: inserts,
    }
}

function createContentEntityResolverWithAdditionalEntities(params: {
    resolver: MemexContentEntityResolver
    contentEntities?: ContentEntity[]
}): MemexContentEntityResolver {
    if (!params.contentEntities?.length) return params.resolver
    const additionalEntities = Object.fromEntries(
        params.contentEntities.map((entity) => [entity.id, entity]),
    ) as Record<string, ContentEntity>
    return {
        getContentEntitiesById: () => ({
            ...params.resolver.getContentEntitiesById(),
            ...additionalEntities,
        }),
        getReferencesByContentEntityId: () =>
            params.resolver.getReferencesByContentEntityId(),
        getReferencesForContentEntityId: (id) =>
            params.resolver.getReferencesForContentEntityId(id),
        resolveContentEntityByAnyId: <T extends ContentEntity = ContentEntity>(
            id?: string,
        ) =>
            resolveContentEntityByAnyIdFromCache<T>(additionalEntities, id) ??
            params.resolver.resolveContentEntityByAnyId<T>(id),
    }
}

function waitForAnimationFrame(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.resolve()
    return new Promise((resolve) => {
        const finish = () => {
            signal.removeEventListener('abort', cancel)
            resolve()
        }
        const cancel = () => {
            cancelAnimationFrame(frame)
            finish()
        }
        const frame = requestAnimationFrame(finish)
        signal.addEventListener('abort', cancel, { once: true })
    })
}

const normalizeSingleLineText = (value: string): string =>
    value.replace(/\r?\n+/g, ' ')

export class MemexEditorLogic extends Logic<
    MemexEditorDependencies & { initialInputs: MemexEditorLogicProps },
    MemexEditorState
> {
    editor: Editor | null = null
    hasInitialized = false
    private editorWrapper: HTMLDivElement | null = null
    private softwareKeyboard: ReturnType<
        typeof observeComposerSoftwareKeyboard
    > | null = null
    private pendingCreatedEditor: Editor | null = null
    private isMounted = false
    private draggedPageImageUrl: string | null = null
    private autoFocusTarget: Editor | null = null
    private readonly editorBootstrapRequests = new LatestRequest(this.signal)
    private editorBootstrapPromise: Promise<void> | undefined
    private hasNotifiedInitialDisplayReady = false
    private hadActiveExternalReferenceSearch = false
    private initialDocumentCommand:
        | InitialEditorDocumentCommand
        | null
        | undefined
    private fallbackContentEntityResolver: {
        globalLogic: ExtUIContextType['globalLogic']
        resolver: MemexContentEntityResolver
    } | null = null
    private initialDocumentContentEntityResolver: MemexContentEntityResolver | null =
        null
    private isDragListenerAttached = false
    private notesOutsideMouseDownCleanup: (() => void) | null = null
    private editorRefValue: MemexEditorRef | null = null
    private lastKnownSelection: EditorSelectionRange | null = null
    private isMentionPopupOpen = false
    private isMentionNavigating = false
    private hasInteractedWithMention = false
    private isTagPickerPopupOpen = false
    private isTagPickerNavigating = false
    private hasInteractedWithTagPicker = false
    private readonly handleEditorSelectionUpdate = ({
        editor,
    }: {
        editor: Editor
    }) => {
        this.captureCurrentSelection(editor)
    }
    private readonly handleEditorBlur = ({ editor }: { editor: Editor }) => {
        this.captureCurrentSelection(editor)
    }
    private readonly handleEditorFocus = ({ editor }: { editor: Editor }) => {
        if (this.currentInputs.context === 'notes' && editor.isEditable) {
            this.deps.globalLogic.setActiveEditorId(this.currentInputs.editorId)
        }
        this.currentInputs.onFocus?.()
        if (!editor.isEditable) return
        const firstChildName = editor.$doc.content.firstChild?.type.name
        if (!firstChildName?.startsWith('memex-')) return
        if (editor.$doc.content.childCount === 1) return
        const secondChildNode = editor.$doc.content.child(1)
        if (secondChildNode?.content.size !== 0) return
        const firstChildSize = editor.$doc.content.firstChild?.nodeSize || 0
        const secondChildPos = 1 + firstChildSize
        editor.commands.focus()
        editor.commands.setTextSelection(secondChildPos)
        editor.commands.scrollIntoView()
    }

    private runProgrammaticEditorMutation<T>(
        editor: Editor,
        mutation: () => T,
    ): T {
        const canSetEditable = typeof editor.setEditable === 'function'
        const shouldRestoreReadOnly =
            canSetEditable && !editor.isEditable && !this.currentInputs.editable

        if (shouldRestoreReadOnly) {
            editor.setEditable(true, false)
        } else if (
            canSetEditable &&
            !editor.isEditable &&
            this.currentInputs.editable
        ) {
            editor.setEditable(true)
        }

        try {
            return mutation()
        } finally {
            if (shouldRestoreReadOnly && !editor.isDestroyed) {
                editor.setEditable(false, false)
            }
        }
    }

    constructor(
        deps: MemexEditorDependencies & {
            initialInputs: MemexEditorLogicProps
        },
    ) {
        const props = deps.initialInputs
        const initialDocumentCommand = getInitialEditorDocumentCommand({
            globalLogic: deps.globalLogic,
            editorId: props.editorId,
        })
        const initialDocumentContentEntityResolver =
            createContentEntityResolverWithAdditionalEntities({
                resolver:
                    props.contentEntityResolver ??
                    createContentEntityResolverFromState(
                        () => deps.globalLogic.state,
                    ),
                contentEntities: initialDocumentCommand?.contentEntities,
            })
        const initialDocumentRuntimeContent = initialDocumentCommand
            ? convertEditorContentToRuntime(
                  props.context,
                  initialDocumentCommand.content,
                  props.type ?? 'user',
                  deps.globalLogic,
                  deps.services.runtimeConfig,
                  props.referenceResolutionState,
                  props.assetUserId,
                  initialDocumentContentEntityResolver,
              )
            : undefined
        super({
            deps,
            initialState: {
                bootstrapEditorState: 'pristine',
                bootstrapEditorError: null,
                isEditorReady: false,
                pendingEdits: false,
                initialContent: initialDocumentRuntimeContent ?? props.content,
                mentionState: null,
                tagPickerState: null,
                isInitialCommandBootstrapComplete:
                    deps.globalLogic.hasPendingEditorCommands?.(
                        props.editorId,
                    ) !== true,
                isInitialDocumentPaintReady:
                    countReferenceNodes(
                        initialDocumentRuntimeContent as JSONContent,
                    ) === 0,
            },
        })
        this.initialDocumentCommand = initialDocumentCommand
        if (initialDocumentCommand) {
            this.initialDocumentContentEntityResolver =
                initialDocumentContentEntityResolver
        }
    }

    protected async onInitialize() {
        this.softwareKeyboard = observeComposerSoftwareKeyboard(
            typeof window === 'undefined' ? undefined : window,
        )
        this.registerCleanup(this.softwareKeyboard.dispose)
        this.registerCleanup(
            watchReferenceDisplaySources({
                globalLogic: this.deps.globalLogic,
                getContent: () => this.currentInputs.content,
                isReadOnly: () => !this.currentInputs.editable,
                onChange: () => {
                    if (!this.signal.aborted) this.refreshEditorFromInputs()
                },
            }),
        )
        if (!this.hasInitialized && this.currentInputs.events) {
            this.hasInitialized = true
            this.listen(this.currentInputs.events, (event: ExtUIEvent) => {
                if (
                    event.type === 'mentionStart' &&
                    event.editorInstanceId === this.currentInputs.editorId
                ) {
                    this.cacheEditorSelectionRange(event.range)
                    this.openMentionPopup(event.query, event.position)
                } else if (
                    event.type === 'mentionClose' &&
                    event.editorInstanceId === this.currentInputs.editorId
                ) {
                    this.closeMentionPopup()
                } else if (
                    event.type === 'tagPickerStart' &&
                    event.editorInstanceId === this.currentInputs.editorId
                ) {
                    this.openTagPickerPopup(event.query, event.position)
                } else if (
                    event.type === 'tagPickerClose' &&
                    event.editorInstanceId === this.currentInputs.editorId
                ) {
                    this.closeTagPickerPopup()
                }
            })
        }
    }

    setInitialState(content: Content) {
        if (
            JSON.stringify(this.state.initialContent) ===
            JSON.stringify(content)
        ) {
            return
        }
        this.setState({ initialContent: content })
    }

    getInitialDocumentContentEntityResolver(): MemexContentEntityResolver {
        if (this.initialDocumentContentEntityResolver) {
            return this.initialDocumentContentEntityResolver
        }
        this.initialDocumentContentEntityResolver =
            createContentEntityResolverWithAdditionalEntities({
                resolver: this.getContentEntityResolver(),
                contentEntities:
                    this.getInitialDocumentCommand()?.contentEntities,
            })
        return this.initialDocumentContentEntityResolver
    }

    getRuntimeContent(): Content | undefined {
        const content = this.currentInputs.content
        if (!content || typeof content === 'string') return content
        return convertEditorContentToRuntime(
            this.currentInputs.context,
            content,
            this.currentInputs.type ?? 'user',
            this.deps.globalLogic,
            this.deps.services.runtimeConfig,
            this.currentInputs.referenceResolutionState,
            this.currentInputs.assetUserId,
            this.getContentEntityResolver(),
        )
    }

    getInitialDocumentRuntimeContent(): Content | undefined {
        const command = this.getInitialDocumentCommand()
        if (!command) return undefined
        return convertEditorContentToRuntime(
            this.currentInputs.context,
            command.content,
            this.currentInputs.type ?? 'user',
            this.deps.globalLogic,
            this.deps.services.runtimeConfig,
            this.currentInputs.referenceResolutionState,
            this.currentInputs.assetUserId,
            this.getInitialDocumentContentEntityResolver(),
        )
    }

    getEditorInitialContent(): Content | undefined {
        return (
            this.getInitialDocumentRuntimeContent() ?? this.getRuntimeContent()
        )
    }

    private getInitialDocumentCommand(): InitialEditorDocumentCommand | null {
        if (this.initialDocumentCommand === undefined) {
            this.initialDocumentCommand = getInitialEditorDocumentCommand({
                globalLogic: this.deps.globalLogic,
                editorId: this.currentInputs.editorId,
            })
        }
        return this.initialDocumentCommand
    }

    private getContentEntityResolver(): MemexContentEntityResolver {
        if (this.currentInputs.contentEntityResolver) {
            return this.currentInputs.contentEntityResolver
        }
        if (
            !this.fallbackContentEntityResolver ||
            this.fallbackContentEntityResolver.globalLogic !==
                this.deps.globalLogic
        ) {
            this.fallbackContentEntityResolver = {
                globalLogic: this.deps.globalLogic,
                resolver: createContentEntityResolverFromState(
                    () => this.deps.globalLogic.state,
                ),
            }
        }
        return this.fallbackContentEntityResolver.resolver
    }

    setEditor(editor: Editor) {
        if (this.editor && this.editor !== editor) {
            this.detachEditorListeners(this.editor)
        }
        this.editor = editor
        this.attachEditorListeners(editor)
        this.setState({ isEditorReady: true })
        this.refreshEditorFromInputs()
        this.refreshNotesOutsideMouseDownListener()
    }

    clearEditor(editorToClear?: Editor) {
        if (editorToClear && this.editor && this.editor !== editorToClear) {
            return
        }

        const activeEditor = editorToClear ?? this.editor
        if (activeEditor) {
            this.detachEditorListeners(activeEditor)
        }
        this.editor = null
        this.lastKnownSelection = null
        this.setState({ isEditorReady: false })
    }

    private attachEditorListeners(editor: Editor) {
        editor.on('selectionUpdate', this.handleEditorSelectionUpdate)
        editor.on('blur', this.handleEditorBlur)
        editor.on('focus', this.handleEditorFocus)
    }

    private detachEditorListeners(editor: Editor) {
        editor.off('selectionUpdate', this.handleEditorSelectionUpdate)
        editor.off('blur', this.handleEditorBlur)
        editor.off('focus', this.handleEditorFocus)
    }

    private captureCurrentSelection(
        editor: Editor | null = this.editor,
    ): EditorSelectionRange | null {
        if (!editor || this.isEditorDestroyed(editor)) {
            return null
        }

        const selection = editor.state.selection
        if (
            !(selection instanceof TextSelection) &&
            !(selection instanceof NodeSelection)
        ) {
            return this.lastKnownSelection
        }

        this.lastKnownSelection = {
            from: selection.from,
            to: selection.to,
        }
        return this.lastKnownSelection
    }

    private isEditorDestroyed(editor: Editor): boolean {
        return editor.isDestroyed === true
    }

    private isCurrentLiveEditor(editor: Editor): boolean {
        return this.editor === editor && !this.isEditorDestroyed(editor)
    }

    private getCurrentLiveEditor(): Editor | null {
        const editor = this.editor
        if (!editor || this.isEditorDestroyed(editor)) {
            return null
        }
        return editor
    }

    private prepareEditorForImperativeFocus(
        editor: Editor,
        force?: boolean,
    ): boolean {
        if (!this.isCurrentLiveEditor(editor)) {
            return false
        }

        if (
            this.currentInputs.editable &&
            (!editor.isEditable || force) &&
            typeof editor.setEditable === 'function'
        ) {
            editor.setEditable(true)
        }

        if (!this.isCurrentLiveEditor(editor)) {
            return false
        }

        if (force) {
            this.currentInputs.onFocus?.()
        }

        return this.isCurrentLiveEditor(editor)
    }

    private focusCurrentEditorView(editor: Editor): boolean {
        if (!this.isCurrentLiveEditor(editor)) {
            return false
        }

        editor.view.focus()
        return this.isCurrentLiveEditor(editor)
    }

    private setCurrentEditorTextSelection(
        editor: Editor,
        selection: EditorSelectionRange | number,
    ): boolean {
        if (!this.isCurrentLiveEditor(editor)) {
            return false
        }

        editor.commands.setTextSelection(selection)
        return this.isCurrentLiveEditor(editor)
    }

    private getDocumentEndSelection(editor: Editor): EditorSelectionRange {
        const endPos = editor.state.doc.content.size
        return {
            from: endPos,
            to: endPos,
        }
    }

    private getDocumentEndCursorPosition(editor: Editor): number {
        return Math.max(1, editor.state.doc.content.size - 1)
    }

    private findReferenceNodePosition(params: {
        editor: Editor
        attrs: MemexReferenceStorageAttrs
        referenceNodeType: string
        minPos?: number
    }): { node: ProseMirrorNode; pos: number } | null {
        const { editor, attrs, referenceNodeType, minPos = 0 } = params
        let referencePosition: { node: ProseMirrorNode; pos: number } | null =
            null

        editor.state.doc.descendants((node, pos) => {
            if (referencePosition != null) {
                return false
            }

            if (
                pos < minPos ||
                node.type.name !== referenceNodeType ||
                node.attrs.contentId !== attrs.contentId ||
                node.attrs.tagId !== (attrs.tagId ?? null)
            ) {
                return true
            }

            referencePosition = { node, pos }
            return false
        })

        return referencePosition
    }

    private isValidSelectionRange(
        editor: Editor,
        range: EditorSelectionRange | null | undefined,
    ): range is EditorSelectionRange {
        if (!range) {
            return false
        }

        const maxPos = editor.state.doc.content.size
        return (
            Number.isInteger(range.from) &&
            Number.isInteger(range.to) &&
            range.from >= 0 &&
            range.to >= range.from &&
            range.to <= maxPos
        )
    }

    private resolveInsertionTarget(
        editor: Editor,
        preferred?: EditorSelectionRange,
    ): EditorSelectionRange {
        const currentSelection = this.captureCurrentSelection(editor)
        const candidates = [
            preferred,
            currentSelection,
            this.lastKnownSelection,
        ]

        for (const candidate of candidates) {
            if (this.isValidSelectionRange(editor, candidate)) {
                return candidate
            }
        }

        return this.getDocumentEndSelection(editor)
    }

    private getInsertableContent(content: Content): Content {
        if (
            content == null ||
            typeof content === 'string' ||
            Array.isArray(content)
        ) {
            return content
        }

        return content.type === 'doc' ? (content.content ?? []) : content
    }

    private convertSimpleHtmlToParagraphContent(htmlContent: string): Content {
        const paragraphTexts = htmlContent
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<\/p>/gi, '\n')
            .replace(/<p[^>]*>/gi, '')
            .replace(/<[^>]*>/g, '')
            .split(/\n+/)
            .map((text) => decodeHTML(text).trim())
            .filter((text) => text.length > 0)

        return paragraphTexts.map((text) => ({
            type: 'paragraph',
            content: [{ type: 'text', text }],
        }))
    }

    private hasMeaningfulNodeContent(
        node: JSONContent | JSONContent[] | string | null | undefined,
    ): boolean {
        if (!node) {
            return false
        }

        if (typeof node === 'string') {
            return node.trim().length > 0
        }

        if (Array.isArray(node)) {
            return node.some((child) => this.hasMeaningfulNodeContent(child))
        }

        if (node.type === 'text') {
            return typeof node.text === 'string' && node.text.trim().length > 0
        }

        if (
            node.type === 'mention' ||
            node.type === 'memex-inline-reference' ||
            node.type === 'memex-block-reference' ||
            node.type === 'image'
        ) {
            return true
        }

        return this.hasMeaningfulNodeContent(node.content)
    }

    private isMeaningfullyEmpty(editor: Editor | null = this.editor): boolean {
        if (!editor || this.isEditorDestroyed(editor)) {
            return true
        }

        return !this.hasMeaningfulNodeContent(editor.getJSON())
    }

    private hasMeaningfulProseMirrorNodeContent(
        node: ProseMirrorNode,
    ): boolean {
        if (node.isText) {
            return node.text?.trim().length !== 0
        }

        if (
            node.type.name === 'mention' ||
            node.type.name === 'memex-inline-reference' ||
            node.type.name === 'memex-block-reference' ||
            node.type.name === 'image'
        ) {
            return true
        }

        for (let index = 0; index < node.childCount; index++) {
            const child = node.child(index)
            if (this.hasMeaningfulProseMirrorNodeContent(child)) {
                return true
            }
        }

        return false
    }

    private getEmptyParagraphReplacementRange(
        editor: Editor,
        selection: EditorSelectionRange,
    ): EditorSelectionRange | null {
        try {
            const resolvedPos = editor.state.doc.resolve(selection.from)

            for (let depth = resolvedPos.depth; depth > 0; depth--) {
                const node = resolvedPos.node(depth)
                if (node.type.name !== 'paragraph') {
                    continue
                }

                if (this.hasMeaningfulProseMirrorNodeContent(node)) {
                    return null
                }

                return {
                    from: resolvedPos.before(depth),
                    to: resolvedPos.after(depth),
                }
            }
        } catch {
            return null
        }

        return null
    }

    private getMeaningfullyEmptyDocumentReplacementRange(
        editor: Editor,
    ): EditorSelectionRange | null {
        const { doc } = editor.state

        if (doc.childCount !== 1) {
            return null
        }

        const firstChild = doc.firstChild
        if (
            firstChild == null ||
            firstChild.type.name !== 'paragraph' ||
            this.hasMeaningfulProseMirrorNodeContent(firstChild)
        ) {
            return null
        }

        return {
            from: 0,
            to: doc.content.size,
        }
    }

    private isAtStartOfTextBlock(
        editor: Editor,
        selection: EditorSelectionRange,
    ): boolean {
        try {
            return editor.state.doc.resolve(selection.from).parentOffset === 0
        } catch {
            return false
        }
    }

    protected async onCleanup() {
        this.releaseEditorOwnership()
        if (this.editor) this.detachEditorListeners(this.editor)
    }

    private releaseEditorOwnership() {
        this.detachDragListeners()
        this.detachNotesOutsideMouseDownListener()
        if (this.hadActiveExternalReferenceSearch) {
            this.closeExternalReferenceSearch()
        }
        if (
            this.deps.globalLogic.getEditor?.(this.currentInputs.editorId) ===
            this.getEditorRef()
        ) {
            this.deps.globalLogic.registerEditor?.(
                this.currentInputs.editorId,
                null,
            )
        }
    }

    setEditorWrapper = (wrapper: HTMLDivElement | null) => {
        this.editorWrapper = wrapper
        this.isMounted = wrapper != null
        if (wrapper) {
            this.attachDragListeners()
            this.refreshNotesOutsideMouseDownListener()
            if (this.editor) {
                this.deps.globalLogic.registerEditor?.(
                    this.currentInputs.editorId,
                    this.getEditorRef(),
                )
            }
            const pendingEditor = this.pendingCreatedEditor
            if (pendingEditor) {
                this.pendingCreatedEditor = null
                void this.handleCreatedEditor(pendingEditor)
            }
        } else {
            this.releaseEditorOwnership()
        }
    }

    refreshEditorFromInputs() {
        const editor = this.getCurrentLiveEditor()
        const runtimeContent = this.getRuntimeContent()
        if (runtimeContent != null) {
            this.setInitialState(runtimeContent)
        }
        if (!editor) return

        if (this.currentInputs.highlightQuery !== undefined) {
            const searchHighlight = editor.extensionManager.extensions.find(
                (extension) => extension.name === 'searchHighlight',
            )
            if (searchHighlight) {
                searchHighlight.options.query =
                    this.currentInputs.highlightQuery
            }
            editor.view.dispatch(editor.state.tr)
        }
        // Tiptap emits an update on every setEditable call, which reaches
        // onContentChanged; a host that stores the content then renders again.
        const editable = !!this.currentInputs.editable
        if (editor.isEditable !== editable) editor.setEditable(editable)

        const isActiveEditor =
            this.deps.globalLogic.state.activeEditorId ===
            this.currentInputs.editorId
        const shouldSyncEditorContent =
            this.state.isInitialCommandBootstrapComplete &&
            this.state.bootstrapEditorState !== 'running' &&
            this.currentInputs.isStreaming !== true &&
            !this.currentInputs.editable &&
            !isActiveEditor
        if (
            shouldSyncEditorContent &&
            runtimeContent != null &&
            JSON.stringify(editor.getJSON()) !== JSON.stringify(runtimeContent)
        ) {
            editor.commands.setContent(runtimeContent)
        }

        if (!this.currentInputs.focusWhenReady) {
            this.autoFocusTarget = null
        } else if (this.autoFocusTarget !== editor) {
            this.autoFocusTarget = editor
            if (!(this.currentInputs.keepOtherFocus && hasFocusElsewhere())) {
                this.focusWithoutHostScroll(true)
            }
        }
        this.refreshNotesOutsideMouseDownListener()
    }

    private refreshNotesOutsideMouseDownListener() {
        this.detachNotesOutsideMouseDownListener()
        const wrapper = this.editorWrapper
        const editor = this.getCurrentLiveEditor()
        const ownerDocument = wrapper?.ownerDocument
        if (
            this.currentInputs.context !== 'notes' ||
            !wrapper ||
            !editor ||
            !ownerDocument
        ) {
            return
        }
        const onMouseDown = (event: MouseEvent) => {
            if (event.composedPath().includes(wrapper)) return
            const selection = ownerDocument.getSelection()
            const hasEditorSelection =
                selection != null &&
                (wrapper.contains(selection.anchorNode) ||
                    wrapper.contains(selection.focusNode))
            if (!editor.isFocused && !hasEditorSelection) return
            editor.view.dom.blur()
            selection?.removeAllRanges()
        }
        ownerDocument.addEventListener('mousedown', onMouseDown, true)
        this.notesOutsideMouseDownCleanup = () =>
            ownerDocument.removeEventListener('mousedown', onMouseDown, true)
    }

    private detachNotesOutsideMouseDownListener() {
        this.notesOutsideMouseDownCleanup?.()
        this.notesOutsideMouseDownCleanup = null
    }

    private readonly handleDocumentDragStart = (event: DragEvent) => {
        const shadowHost = document.getElementById(MEMEX_IN_PAGE_UI_HOST_ID)
        if (isDragFromMemexUi(event, shadowHost)) {
            this.draggedPageImageUrl = null
            return
        }
        const target = event.target instanceof Element ? event.target : null
        this.draggedPageImageUrl = extractImageUrlFromElement(target) ?? null
    }

    private readonly clearDraggedPageImageUrl = () => {
        this.draggedPageImageUrl = null
    }

    private attachDragListeners() {
        if (this.isDragListenerAttached) return
        document.addEventListener(
            'dragstart',
            this.handleDocumentDragStart,
            true,
        )
        document.addEventListener(
            'dragend',
            this.clearDraggedPageImageUrl,
            true,
        )
        this.isDragListenerAttached = true
    }

    private detachDragListeners() {
        if (!this.isDragListenerAttached) return
        document.removeEventListener(
            'dragstart',
            this.handleDocumentDragStart,
            true,
        )
        document.removeEventListener(
            'dragend',
            this.clearDraggedPageImageUrl,
            true,
        )
        this.isDragListenerAttached = false
    }

    getEditorRef(): MemexEditorRef {
        if (this.editorRefValue) return this.editorRefValue
        this.editorRefValue = {
            isReady: () => this.editor != null,
            waitUntilReady: (timeoutMs = 5000) =>
                this.waitUntilReady(timeoutMs),
            focus: this.focus,
            focusWithoutHostScroll: this.focusWithoutHostScroll,
            focusEndWithoutHostScroll: this.focusEndWithoutHostScroll,
            getEditorJSONState: this.getEditorJSONState,
            getEditorHtmlState: () =>
                this.getEditorHtmlState(this.currentInputs.type),
            getSelectedText: this.getSelectedText,
            insertVoiceProcessingPlaceholder:
                this.insertVoiceProcessingPlaceholder,
            replaceVoiceProcessingPlaceholder:
                this.replaceVoiceProcessingPlaceholder,
            removeVoiceProcessingPlaceholder:
                this.removeVoiceProcessingPlaceholder,
            setContent: (content) =>
                this.setContent(this.toRuntimeContent(content)),
            insertStructuredContentAtCursor: (content, options) =>
                this.insertStructuredContentAtCursor(
                    this.toRuntimeContent(content),
                    options,
                ),
            appendStructuredContent: this.appendStructuredContent,
            appendText: this.appendText,
            addMention: (mention, options) =>
                this.addMention(mention, this.currentInputs.type, options),
            appendContent: this.appendContent,
            getEditorId: this.getEditorId,
            insertImageFromBase64: this.insertImageFromBase64,
            clearContent: this.clearContent,
            confirmEdit: (options) => this.confirmEditFromRef(options),
            executeEditorCommand: this.executeEditorCommand,
            cancelEdit: () => this.onCancel(true),
            onBlur: this.onBlur,
            isEmpty: this.isEmpty,
            isFocused: () => this.editor?.isFocused === true,
            isEditable: this.isEditable,
            setAnimationEnabled: (enabled) =>
                this.editor?.commands.setAnimationEnabled(enabled),
            resetSegmentIndex: () => this.editor?.commands.resetSegmentIndex(),
        }
        return this.editorRefValue
    }

    private async waitUntilReady(timeoutMs: number) {
        const startedAt = Date.now()
        while (this.editor == null && !this.signal.aborted) {
            if (Date.now() - startedAt >= timeoutMs) {
                throw new Error(
                    `Editor ${this.currentInputs.editorId} is not ready`,
                )
            }
            await new Promise<void>((resolve) => {
                const finish = () => {
                    globalThis.clearTimeout(timer)
                    this.signal.removeEventListener('abort', finish)
                    resolve()
                }
                const timer = globalThis.setTimeout(finish, 25)
                this.signal.addEventListener('abort', finish, { once: true })
            })
        }
    }

    private toRuntimeContent(content: Content): Content {
        if (!content || typeof content === 'string') return content
        return convertEditorContentToRuntime(
            this.currentInputs.context,
            content,
            this.currentInputs.type ?? 'user',
            this.deps.globalLogic,
            this.deps.services.runtimeConfig,
            this.currentInputs.referenceResolutionState,
            this.currentInputs.assetUserId,
            this.getInitialDocumentContentEntityResolver(),
        )
    }

    private isAskAiDebugEnabled(): boolean {
        return (
            (
                globalThis as typeof globalThis & {
                    __MEMEX_DEBUG_ASK_AI?: boolean
                }
            ).__MEMEX_DEBUG_ASK_AI === true ||
            globalThis.localStorage?.getItem('__MEMEX_DEBUG_ASK_AI') === 'true'
        )
    }

    private confirmEditFromRef(options?: EditorConfirmEditOptions) {
        if (this.isAskAiDebugEnabled()) {
            this.deps.services.logger.debug(
                '[AskAI][memex-editor-ref] confirmEdit',
                {
                    editorId: this.currentInputs.editorId,
                },
            )
        }
        this.confirmEdit(options ?? true)
    }

    executeEditorCommand = async (
        request: EditorCommandRequest,
    ): Promise<boolean> => {
        if (this.isAskAiDebugEnabled()) {
            this.deps.services.logger.debug(
                '[AskAI][memex-editor-ref] executeEditorCommand:start',
                {
                    editorId: this.currentInputs.editorId,
                    logicEditorReady: this.editor != null,
                },
            )
        }
        if (request.requireReady === true) {
            await this.waitUntilReady(request.timeoutMs ?? 5000)
        }
        const result = await executeEditorCommandRequest({
            logger: this.deps.services.logger,
            request,
            editorId: this.currentInputs.editorId,
            actions: this.currentInputs.commandActions,
            events: this.currentInputs.events,
            editor: {
                focus: this.focus,
                focusWithoutHostScroll: this.focusWithoutHostScroll,
                focusEndWithoutHostScroll: this.focusEndWithoutHostScroll,
                setContent: (content) =>
                    this.setContent(this.toRuntimeContent(content)),
                appendContent: this.appendContent,
                addMention: (mention) =>
                    this.addMention(mention, this.currentInputs.type),
                clearContent: this.clearContent,
                confirmEdit: (options) => this.confirmEdit(options),
                isEmpty: this.isEmpty,
            },
        })
        if (this.isAskAiDebugEnabled()) {
            this.deps.services.logger.debug(
                '[AskAI][memex-editor-ref] executeEditorCommand:result',
                {
                    editorId: this.currentInputs.editorId,
                    result,
                },
            )
        }
        return result
    }

    getEditorOptions(props = this.currentInputs) {
        const editorId = props.editorId
        const editorState = props.editorState ?? 'default'
        return {
            injectCSS: false,
            immediatelyRender: false,
            // A node, mark or attribute extension here also belongs in
            // `createMemexDocumentExtensions`: static content builds the
            // same schema from it.
            extensions: [
                StarterKit.configure({
                    undoRedo: { newGroupDelay: COMPOSER_UNDO_GROUP_DELAY },
                }),
                ComposerUndoGroupingExtension,
                TaskList,
                TaskItem.configure({ nested: true }),
                MemexImage,
                Placeholder.configure({
                    placeholder: props.placeholder ?? 'Type something...',
                    emptyEditorClass: 'is-editor-empty',
                    showOnlyWhenEditable: !props.showPlaceholderWhenReadOnly,
                }),
                ...(editorState === 'search'
                    ? []
                    : [
                          createMentionSuggestionExtension(
                              props.events,
                              editorId,
                              // Notes allow inserting a reference directly after text.
                              props.context === 'notes',
                          ),
                      ]),
                createTagPickerSuggestionExtension(props.events, editorId),
                InlineMention,
                InlineUser,
                BlockMention,
                Mathematics.configure({ katexOptions: MEMEX_KATEX_OPTIONS }),
                StreamAnimationExtension.configure({
                    enabled: props.type === 'assistant' && props.isStreaming,
                }),
                SearchHighlightExtension.configure({
                    query: props.highlightQuery || '',
                    literal: props.context === 'agent-chat',
                }),
                VoiceProcessingPlaceholderExtension,
                InlineChipKeysExtension,
                TableKit.configure({ table: { resizable: false } }),
                ParagraphTextAlignExtension,
            ],
            content: this.getEditorInitialContent(),
            editable: !!props.editable,
            autofocus:
                props.focusWhenReady === true &&
                !(props.keepOtherFocus === true && hasFocusElsewhere()),
            onCreate: ({ editor }: { editor: Editor }) =>
                this.handleTiptapCreate(editor),
            onUpdate: ({ editor }: { editor: Editor }) =>
                this.currentInputs.onContentChanged?.(editor.getJSON()),
            editorProps: {
                attributes: {
                    class: `memex-editor ${props.context === 'agent-chat' ? 'composer-tiptap' : ''} ${props.className || ''} ${props.type ?? 'user'}`,
                    ...(props.editable
                        ? { 'data-slot': 'composer-input' }
                        : {}),
                    role: 'textbox',
                    'aria-multiline':
                        editorState === 'search' ? 'false' : 'true',
                    'aria-label':
                        props.editorState === 'search'
                            ? 'Search'
                            : props.context === 'agent-chat'
                              ? 'Chat message'
                              : props.context === 'notes'
                                ? 'Note editor'
                                : 'Text editor',
                },
                handlePaste: (
                    view: EditorView,
                    event: ClipboardEvent,
                    slice: Slice,
                ) => this.handlePaste(view, event, slice),
                handleDrop: (
                    view: {
                        posAtCoords: (coords: {
                            left: number
                            top: number
                        }) => { pos: number } | null
                    },
                    event: DragEvent,
                ) => this.handleDrop(view, event),
                handleDOMEvents: {
                    keydown: (view: EditorView, event: KeyboardEvent) => {
                        if (isComposerComposing(view, event)) {
                            event.stopPropagation()
                            return event.key === 'Enter'
                        }
                        if (this.handleCentralizedKeydown(event)) return true
                        this.currentInputs.onKeyDown?.(event)
                        return event.defaultPrevented
                    },
                    keyup: (_view: unknown, event: Event) => {
                        event.stopPropagation()
                        return false
                    },
                    input: (_view: unknown, event: Event) => {
                        event.stopPropagation()
                        return false
                    },
                    beforeinput: (_view: unknown, event: Event) => {
                        event.stopPropagation()
                        return false
                    },
                },
                transformPasted: (slice: Slice) =>
                    this.hydratePastedReferences(slice),
                transformCopied: (slice: Slice) => slice,
                clipboardTextSerializer: serializeComposerClipboardText,
            },
        }
    }

    private handleTiptapCreate(editor: Editor) {
        if (this.isAskAiDebugEnabled()) {
            this.deps.services.logger.debug(
                '[AskAI][memex-editor] tiptap onCreate',
                {
                    editorId: this.currentInputs.editorId,
                    hasMounted: this.isMounted,
                },
            )
        }
        ;(editor as Editor & { editorId: string }).editorId =
            this.currentInputs.editorId
        editor.on('destroy', () => this.handleTiptapDestroy(editor))
        if (this.isMounted) {
            void this.handleCreatedEditor(editor)
        } else {
            this.pendingCreatedEditor = editor
        }
    }

    private handleTiptapDestroy(editor: Editor) {
        if (this.isAskAiDebugEnabled()) {
            this.deps.services.logger.debug(
                '[AskAI][memex-editor] tiptap destroy',
                {
                    editorId: this.currentInputs.editorId,
                },
            )
        }
        this.clearEditor(editor)
        if (
            this.deps.globalLogic.getEditor?.(this.currentInputs.editorId) ===
            this.getEditorRef()
        ) {
            this.deps.globalLogic.registerEditor?.(
                this.currentInputs.editorId,
                null,
            )
        }
    }

    private async handleCreatedEditor(editor: Editor) {
        if (this.signal.aborted) return
        if (
            this.editor === editor &&
            this.state.isInitialCommandBootstrapComplete
        ) {
            return
        }
        if (this.isAskAiDebugEnabled()) {
            this.deps.services.logger.debug(
                '[AskAI][memex-editor] handleCreatedEditor:start',
                {
                    editorId: this.currentInputs.editorId,
                },
            )
        }
        const signal = this.editorBootstrapRequests.start()
        if (this.editorBootstrapPromise) {
            await this.editorBootstrapPromise
        }
        if (signal.aborted) return
        this.setEditor(editor)
        this.deps.globalLogic.registerEditor?.(
            this.currentInputs.editorId,
            this.getEditorRef(),
        )
        this.editorBootstrapPromise = this.executeTask(
            'bootstrapEditor',
            async () => {
                try {
                    await this.drainPendingEditorCommands(editor, signal)
                } finally {
                    if (!signal.aborted) {
                        this.setState({
                            isInitialCommandBootstrapComplete: true,
                        })
                        this.currentInputs.onEditorReady?.(editor)
                    }
                }
            },
        )
        await this.editorBootstrapPromise
    }

    private async waitForRenderedReferenceDom(
        createdEditor: Editor,
        signal: AbortSignal,
        expectedReferenceCount = countReferenceNodes(
            createdEditor.getJSON() as JSONContent,
        ),
    ) {
        if (expectedReferenceCount === 0) return
        for (let attempts = 0; attempts < 4 && !signal.aborted; attempts++) {
            await waitForAnimationFrame(signal)
            if (
                countRenderedReferenceNodes(this.editorWrapper) >=
                expectedReferenceCount
            )
                return
        }
    }

    private notifyInitialDisplayReady() {
        this.setState({ isInitialDocumentPaintReady: true })
        if (this.hasNotifiedInitialDisplayReady) return
        this.hasNotifiedInitialDisplayReady = true
        this.currentInputs.onInitialDisplayReady?.()
    }

    private async drainPendingEditorCommands(
        createdEditor: Editor,
        signal: AbortSignal,
    ) {
        const commands =
            this.deps.globalLogic.getPendingEditorCommands?.(
                this.currentInputs.editorId,
            ) ?? []
        if (commands.length === 0) {
            await this.waitForRenderedReferenceDom(createdEditor, signal)
            await waitForAnimationFrame(signal)
            if (signal.aborted) return
            this.notifyInitialDisplayReady()
            return
        }
        for (const command of commands) {
            try {
                const initialCommand = this.getInitialDocumentCommand()
                const isInitial =
                    initialCommand != null &&
                    (command === initialCommand.command ||
                        (typeof command.id === 'number' &&
                            command.id === initialCommand.command.id))
                if (isInitial && initialCommand) {
                    await waitForAnimationFrame(signal)
                    const contentCommand: EditorCommandRequest = {
                        ...command,
                        requireEmpty: false,
                        operations: [
                            {
                                type: 'setDocumentContent',
                                content: initialCommand.content,
                                contentEntities: initialCommand.contentEntities,
                            },
                        ],
                    }
                    if (
                        contentCommand.operations.length > 0 &&
                        !(await this.executeEditorCommand(contentCommand))
                    )
                        continue
                    await this.waitForRenderedReferenceDom(
                        createdEditor,
                        signal,
                    )
                    await waitForAnimationFrame(signal)
                }
                const commandToExecute: EditorCommandRequest =
                    isInitial && initialCommand
                        ? {
                              ...command,
                              requireEmpty: false,
                              operations: command.operations.filter(
                                  (operation) =>
                                      !initialCommand.bootstrappedOperations.includes(
                                          operation,
                                      ),
                              ),
                          }
                        : command
                if (commandToExecute.operations.length > 0) {
                    if (!(await this.executeEditorCommand(commandToExecute)))
                        continue
                    await this.waitForRenderedReferenceDom(
                        createdEditor,
                        signal,
                    )
                    await waitForAnimationFrame(signal)
                }
                if (typeof command.id === 'number') {
                    this.deps.globalLogic.acknowledgePendingEditorCommands?.(
                        this.currentInputs.editorId,
                        [command.id],
                    )
                }
            } catch (error) {
                this.deps.services.logger.error(
                    'Error executing pending editor command',
                    { error },
                )
            }
        }
        if (signal.aborted) return
        this.notifyInitialDisplayReady()
    }

    private hydratePastedReferences(slice: Slice): Slice {
        const editor = this.getCurrentLiveEditor()
        if (!editor || !clipboardContainsReferences(slice)) return slice
        const hydrateFragment = (fragment: Fragment): Fragment => {
            const nodes: ProseMirrorNode[] = []
            fragment.forEach((node) => {
                if (
                    node.type.name === 'memex-inline-reference' ||
                    node.type.name === 'memex-block-reference'
                ) {
                    const runtime = buildReferenceRuntime(
                        toStorageReference(node.attrs),
                        this.currentInputs.type ?? 'user',
                        this.deps.globalLogic,
                        this.deps.services.runtimeConfig,
                        this.currentInputs.referenceResolutionState,
                        this.currentInputs.assetUserId,
                        this.getContentEntityResolver(),
                    )
                    nodes.push(
                        node.type.create(
                            {
                                ...node.attrs,
                                ...runtime.attrs,
                                renderType: node.isInline ? 'small' : 'big',
                            },
                            node.content,
                            node.marks,
                        ),
                    )
                    return
                }
                nodes.push(
                    node.isLeaf
                        ? node
                        : node.copy(hydrateFragment(node.content)),
                )
            })
            return Fragment.fromArray(nodes)
        }
        return new Slice(
            hydrateFragment(slice.content),
            slice.openStart,
            slice.openEnd,
        )
    }

    private handlePaste(
        view: EditorView,
        event: ClipboardEvent,
        slice: Slice,
    ): boolean {
        const editor = this.getCurrentLiveEditor()
        const clipboardData = event.clipboardData
        if (!editor?.isEditable || !clipboardData) return false
        const text = readPastedPlainText(clipboardData)
        if (this.currentInputs.editorState === 'search') {
            if (text.trim().length === 0) return false
            event.preventDefault()
            event.stopPropagation()
            editor
                .chain()
                .focus(false, { scrollIntoView: false })
                .command(({ tr }) => {
                    markAsClipboardEdit(tr, 'paste')
                    return true
                })
                .insertContent({
                    type: 'text',
                    text: normalizeSingleLineText(text),
                })
                .run()
            return true
        }
        const imageItems = Array.from(clipboardData.items).filter((item) =>
            item.type.startsWith('image/'),
        )
        if (imageItems.length > 0) {
            event.preventDefault()
            event.stopPropagation()
            for (const item of imageItems) {
                const file = item.getAsFile()
                if (file) void this.insertAndUploadImage({ file })
            }
            return true
        }
        if (text && view.state.selection.$from.parent.type.spec.code) {
            event.preventDefault()
            event.stopPropagation()
            const { from, to } = view.state.selection
            view.dispatch(
                markAsClipboardEdit(
                    view.state.tr.insertText(text, from, to),
                    'paste',
                ).scrollIntoView(),
            )
            return true
        }
        if (this.currentInputs.context !== 'agent-chat') return false
        const hasReferences = clipboardContainsReferences(slice)
        if (!hasReferences && text.length === 0) return false
        const pastedDocument = hasReferences
            ? (compactComposerReferences({
                  type: 'doc',
                  content: slice.content.toJSON(),
              }) as JSONContent)
            : null
        const content = pastedDocument
            ? composerParagraphInsertion(pastedDocument.content ?? [])
            : plainTextParagraphInsertion(text)
        const insertion = inlineChipInsertion(
            view.state.doc,
            view.state.selection,
            content,
        )
        event.preventDefault()
        event.stopPropagation()
        editor
            .chain()
            .command(({ tr }) => {
                markAsClipboardEdit(tr, 'paste')
                return true
            })
            .insertContentAt(insertion.range, insertion.content)
            .scrollIntoView()
            .run()
        return true
    }

    private handleDrop(
        view: {
            posAtCoords: (coords: {
                left: number
                top: number
            }) => { pos: number } | null
        },
        event: DragEvent,
    ): boolean {
        const editor = this.getCurrentLiveEditor()
        if (!editor) return false
        const memexRefData = event.dataTransfer?.getData(
            'application/x-memex-reference',
        )
        if (memexRefData) {
            try {
                const { contentId } = JSON.parse(memexRefData)
                const dropPos = view.posAtCoords({
                    left: event.clientX,
                    top: event.clientY,
                })?.pos
                if (dropPos != null) {
                    event.preventDefault()
                    event.stopPropagation()
                    editor.commands.setTextSelection(dropPos)
                    void this.insertReferenceContent(
                        { contentId },
                        this.currentInputs.type ?? 'user',
                    )
                    return true
                }
            } catch (error) {
                this.deps.services.logger.error(
                    'Failed to parse Memex drag data',
                    { error },
                )
            }
        }
        const files = event.dataTransfer?.files
        const imageFiles = files
            ? Array.from(files).filter((file) => file.type.startsWith('image/'))
            : []
        const usableFiles = imageFiles.filter((file) => file.size > 0)
        const rememberedUrl = this.draggedPageImageUrl ?? undefined
        let imageUrl: string | undefined
        let detectedImageSourceUrl = rememberedUrl
        if (imageFiles.length === 0) {
            imageUrl = extractImageUrlFromElement(
                document.elementFromPoint(event.clientX, event.clientY),
            )
            detectedImageSourceUrl = imageUrl ?? rememberedUrl
        }
        imageUrl ??= normalizeDroppedImageUrl(
            rememberedUrl ||
                event.dataTransfer?.getData('text/uri-list') ||
                event.dataTransfer?.getData('text/plain'),
        )
        if (usableFiles.length === 0 && !imageUrl) {
            this.draggedPageImageUrl = null
            if (imageFiles.length > 0 || detectedImageSourceUrl) {
                event.preventDefault()
                event.stopPropagation()
                if (this.currentInputs.events) {
                    showUnsupportedImageDropError(
                        this.currentInputs.events,
                        this.deps.services.logger,
                    )
                }
                return true
            }
            return false
        }
        const dropPos = view.posAtCoords({
            left: event.clientX,
            top: event.clientY,
        })?.pos
        event.preventDefault()
        event.stopPropagation()
        for (const file of usableFiles) {
            void this.insertAndUploadImage({
                file,
                insertAt: dropPos,
                originalUrl: imageUrl,
            })
        }
        this.draggedPageImageUrl = null
        return true
    }

    handleMentionSelect = (params: {
        entity: ContentEntity & { searchChunkContext?: SearchChunkContext }
        rangeToDelete?: { from: number; to: number }
    }) => {
        const editor = this.getCurrentLiveEditor()
        if (!editor) return
        this.closeMentionPopup()
        const suggestionState = mentionSuggestionPluginKey.getState(
            editor.state,
        ) as {
            active: boolean
            range: { from: number; to: number }
        } | null
        void this.insertMentionFromEntity({
            entity: params.entity,
            editorRole: this.currentInputs.type ?? 'user',
            rangeToDelete:
                params.rangeToDelete ??
                (suggestionState?.active ? suggestionState.range : undefined),
            insertWithNewParagraph: true,
        })
    }

    handleTagPickerSelect = async (tag: TagEntity) => {
        const editor = this.getCurrentLiveEditor()
        if (!editor) return
        this.closeTagPickerPopup()
        const suggestionState = tagPickerSuggestionPluginKey.getState(
            editor.state,
        ) as {
            active: boolean
            range: { from: number; to: number }
        } | null
        if (!suggestionState?.active) return
        if (this.currentInputs.editorState === 'search') {
            editor
                .chain()
                .focus(false, { scrollIntoView: false })
                .insertContentAt(suggestionState.range, {
                    type: 'text',
                    text: `#${tag.name} `,
                })
                .run()
            return
        }
        void this.insertTagReference({
            tag,
            editorRole: this.currentInputs.type ?? 'user',
            rangeToDelete: suggestionState.range,
        })
    }

    closeMentionPopupAndEmit = () => {
        this.closeMentionPopup()
        this.currentInputs.events?.emitDetached({
            type: 'mentionClose',
            editorInstanceId: this.currentInputs.editorId,
        })
    }

    closeTagPickerPopupAndEmit = () => {
        this.closeTagPickerPopup()
        this.currentInputs.events?.emitDetached({
            type: 'tagPickerClose',
            editorInstanceId: this.currentInputs.editorId,
        })
    }

    private clearNodeSelectionBeforeBlur() {
        if (
            !this.editor ||
            this.editor.state.selection instanceof TextSelection
        ) {
            return
        }

        this.editor.commands.setTextSelection(
            this.editor.state.doc.content.size,
        )
    }

    confirmEdit(externalOrOptions?: boolean | EditorConfirmEditOptions) {
        const external = externalOrOptions === true
        const options =
            typeof externalOrOptions === 'object'
                ? externalOrOptions
                : undefined
        this.clearNodeSelectionBeforeBlur()
        this.editor?.commands.blur()
        if (!external) {
            this.currentInputs.onConfirm(options)
        }
    }
    onCancel(external?: boolean) {
        this.clearNodeSelectionBeforeBlur()
        this.editor?.commands.blur()
        if (!external) {
            this.currentInputs.onCancel()
        }
        if (!this.state.initialContent) return
        this.editor?.commands.setContent(this.state.initialContent)
    }

    private cacheEditorSelectionRange(range?: EditorSelectionRange) {
        const editor = this.getCurrentLiveEditor()
        if (!editor || !range || !this.isValidSelectionRange(editor, range)) {
            return
        }

        this.lastKnownSelection = range
    }

    consumeCachedMentionTriggerRange() {
        const editor = this.getCurrentLiveEditor()
        const range = this.lastKnownSelection
        if (
            !editor ||
            !this.isValidSelectionRange(editor, range) ||
            range.from === range.to
        ) {
            return
        }

        const insertionPosition = range.from
        this.runProgrammaticEditorMutation(editor, () => {
            editor.commands.deleteRange(range)
        })
        if (!this.isCurrentLiveEditor(editor)) {
            return
        }

        const collapsedPosition = Math.min(
            insertionPosition,
            editor.state.doc.content.size,
        )
        const collapsedRange = {
            from: collapsedPosition,
            to: collapsedPosition,
        }
        if (!this.isValidSelectionRange(editor, collapsedRange)) {
            return
        }

        this.lastKnownSelection = collapsedRange
        editor.commands.setTextSelection(collapsedRange)
    }

    openMentionPopup(query: string, position: { x: number; y: number }) {
        this.setMentionState({
            isActive: true,
            query,
            position,
        })
        this.openExternalReferenceSearch()
    }

    closeMentionPopup() {
        this.setMentionState(null)
    }

    private openExternalReferenceSearch() {
        if (
            !this.currentInputs.onReferenceSearchStateChange ||
            this.hadActiveExternalReferenceSearch ||
            !this.state.mentionState?.isActive
        ) {
            return
        }
        this.hadActiveExternalReferenceSearch = true
        this.currentInputs.onReferenceSearchStateChange({
            editorId: this.currentInputs.editorId,
            onClose: this.closeExternalReferenceSearchFromOverlay,
        })
        const editor = this.getCurrentLiveEditor()
        if (editor) exitSuggestion(editor.view, mentionSuggestionPluginKey)
        this.consumeCachedMentionTriggerRange()
    }

    closeExternalReferenceSearch = () => {
        this.hadActiveExternalReferenceSearch = false
        this.currentInputs.onReferenceSearchStateChange?.(null)
    }

    private closeExternalReferenceSearchFromOverlay = () => {
        this.closeMentionPopupAndEmit()
        this.closeExternalReferenceSearch()
    }

    openTagPickerPopup(query: string, position: { x: number; y: number }) {
        this.setTagPickerState({
            isActive: true,
            query,
            position,
        })
    }

    closeTagPickerPopup() {
        this.setTagPickerState(null)
    }

    private setMentionState(state: PopupState) {
        this.setState({ mentionState: state })
        this.isMentionPopupOpen = state?.isActive || false
        if (!state?.isActive) {
            this.isMentionNavigating = false
            this.hasInteractedWithMention = false
        }
    }

    private setTagPickerState(state: PopupState) {
        this.setState({ tagPickerState: state })
        this.isTagPickerPopupOpen = state?.isActive || false
        if (!state?.isActive) {
            this.isTagPickerNavigating = false
            this.hasInteractedWithTagPicker = false
        }
    }

    handleCentralizedKeydown = (event: KeyboardEvent): boolean => {
        const isCmdEnter =
            event.key === 'Enter' && (event.metaKey || event.ctrlKey)
        const isEscape = event.key === 'Escape'
        const isArrowDown = event.key === 'ArrowDown'
        const isArrowUp = event.key === 'ArrowUp'
        const isEnter = event.key === 'Enter'

        event.stopPropagation()

        if (this.isTagPickerPopupOpen) {
            if (isEscape || isArrowDown || isArrowUp || isEnter) {
                this.isTagPickerNavigating = true
                this.hasInteractedWithTagPicker = true
                event.preventDefault()

                if (isEscape) {
                    this.currentInputs.events.emitDetached({
                        type: 'tagPickerClose',
                        editorInstanceId: this.currentInputs.editorId,
                    })
                    return true
                }

                this.currentInputs.events.emitDetached({
                    type: 'tagPickerKeyDown',
                    editorInstanceId: this.currentInputs.editorId,
                    key: event.key,
                    metaKey: event.metaKey,
                    ctrlKey: event.ctrlKey,
                })
                return true
            }

            if (!this.hasInteractedWithTagPicker) {
                return false
            }
            event.stopPropagation()
            event.preventDefault()
            return false
        } else if (this.isMentionPopupOpen) {
            if (isEscape || isArrowDown || isArrowUp || isEnter) {
                this.isMentionNavigating = true
                this.hasInteractedWithMention = true
                event.stopPropagation()
                event.preventDefault()
                this.currentInputs.events.emitDetached({
                    type: 'mentionKeyDown',
                    editorInstanceId: this.currentInputs.editorId,
                    key: event.key,
                })
                return true
            }

            if (!this.hasInteractedWithMention) {
                return false
            }
        }

        if (!this.isMentionPopupOpen && !this.isTagPickerPopupOpen) {
            const isChatEditor = this.currentInputs.context === 'agent-chat'
            if (
                isChatEditor &&
                isEnter &&
                !isCmdEnter &&
                this.editor?.isEditable
            ) {
                if (this.editor.isActive('codeBlock')) {
                    if (
                        exitComposerCodeBlockOnTrailingBlankLines(
                            this.editor.view,
                        ) ||
                        insertComposerIndentedCodeNewline(this.editor.view)
                    ) {
                        event.preventDefault()
                        return true
                    }
                    return false
                }
                if (convertComposerCodeFenceOnEnter(this.editor.view)) {
                    event.preventDefault()
                    return true
                }
            }
            const isChatEnter =
                isChatEditor &&
                isEnter &&
                !event.shiftKey &&
                !event.altKey &&
                !event.repeat &&
                !this.softwareKeyboard?.isOpen()
            if (
                (isCmdEnter && (!isChatEditor || !event.repeat)) ||
                isChatEnter
            ) {
                event.preventDefault()
                event.stopPropagation()
                if (this.editor?.isEditable) {
                    this.confirmEdit({ saveAsPrivate: event.shiftKey })
                }
                return true
            }
            if (
                this.currentInputs.context === 'agent-chat' &&
                isEnter &&
                event.shiftKey &&
                this.editor?.isEditable
            ) {
                event.preventDefault()
                this.editor.commands.keyboardShortcut('Enter')
                return true
            }
        }
        if (isEscape) {
            event.preventDefault()
            event.stopPropagation()
            if (this.editor) {
                this.currentInputs.onCancel()
            }
            return true
        }

        event.stopPropagation()
        return false
    }

    private isCurrentNoteSourceReference(contentId: string | undefined) {
        if (contentId == null) return false
        const contentState = this.deps.globalLogic.state
        const sourceId =
            this.currentInputs.currentContentEntityId ??
            contentState.currentContentEntity
        if (typeof sourceId !== 'string') return false
        const sourceEntity = resolveContentEntityByAnyId(contentState, sourceId)
        return getContentEntityIdentityIds(sourceEntity, sourceId).has(
            contentId,
        )
    }

    insertReferenceContent = async (
        attrs: MemexReferenceStorageAttrs,
        editorRole: 'user' | 'assistant',
        options?: {
            rangeToDelete?: { from: number; to: number }
            insertionTarget?: { from: number; to: number }
            insertWithNewParagraph?: boolean
        },
    ) => {
        const editor = this.getCurrentLiveEditor()
        if (!editor) {
            return
        }

        const {
            rangeToDelete,
            insertionTarget,
            insertWithNewParagraph = false,
        } = options ?? {}

        try {
            return this.runProgrammaticEditorMutation(editor, () => {
                if (!this.isCurrentLiveEditor(editor)) {
                    return
                }

                const runtime = buildReferenceRuntime(
                    attrs,
                    editorRole,
                    this.deps.globalLogic,
                    this.deps.services.runtimeConfig,
                    'settled',
                    undefined,
                    this.currentInputs.contentEntityResolver,
                )
                const resolvedInsertionTarget = this.resolveInsertionTarget(
                    editor,
                    rangeToDelete ?? insertionTarget,
                )
                if (!this.isCurrentLiveEditor(editor)) {
                    return
                }

                const referenceId = runtime.attrs.contentId
                const isVideoTimestamp =
                    runtime.referenceType === 'youtube-range-selector' &&
                    runtime.attrs.endTime == null
                const useInlineReference =
                    this.currentInputs.context === 'agent-chat' ||
                    (this.currentInputs.context === 'notes' &&
                        (isVideoTimestamp ||
                            ((runtime.referenceType === 'page' ||
                                runtime.referenceType === 'view' ||
                                runtime.referenceType === 'chat-thread' ||
                                runtime.referenceType === 'chat-message') &&
                                !this.isCurrentNoteSourceReference(
                                    typeof referenceId === 'string'
                                        ? referenceId
                                        : attrs.contentId,
                                ))))
                const referenceNodeType = useInlineReference
                    ? 'memex-inline-reference'
                    : runtime.nodeName
                const referenceNode = {
                    type: referenceNodeType,
                    attrs: {
                        ...runtime.attrs,
                        renderType:
                            referenceNodeType === 'memex-inline-reference'
                                ? 'small'
                                : runtime.renderType,
                        referenceType: runtime.referenceType,
                    },
                }

                if (referenceNodeType === 'memex-inline-reference') {
                    const insertion = inlineChipInsertion(
                        editor.state.doc,
                        resolvedInsertionTarget,
                        [referenceNode],
                    )
                    const chain = editor
                        .chain()
                        .focus(false, { scrollIntoView: false })
                        .command(({ tr }) => {
                            markAsClipboardEdit(tr, 'paste')
                            return true
                        })
                        .insertContentAt(insertion.range, insertion.content)
                    if (!this.isCurrentLiveEditor(editor)) {
                        return
                    }
                    chain.run()
                } else {
                    const chain = editor
                        .chain()
                        .focus(false, { scrollIntoView: false })
                        .insertContentAt(resolvedInsertionTarget, referenceNode)
                    if (!this.isCurrentLiveEditor(editor)) {
                        return
                    }
                    chain.run()

                    if (insertWithNewParagraph) {
                        if (!this.isCurrentLiveEditor(editor)) {
                            return
                        }
                        const referencePosition =
                            this.findReferenceNodePosition({
                                editor,
                                attrs,
                                referenceNodeType: runtime.nodeName,
                                minPos: resolvedInsertionTarget.from,
                            })

                        if (referencePosition) {
                            const afterReferencePos =
                                referencePosition.pos +
                                referencePosition.node.nodeSize
                            const trailingNode =
                                editor.state.doc.resolve(
                                    afterReferencePos,
                                ).nodeAfter
                            const needsTrailingParagraph =
                                trailingNode?.type.name !== 'paragraph' ||
                                trailingNode.childCount > 0

                            if (needsTrailingParagraph) {
                                if (!this.isCurrentLiveEditor(editor)) {
                                    return
                                }
                                editor.commands.insertContentAt(
                                    afterReferencePos,
                                    {
                                        type: 'paragraph',
                                    },
                                )
                            }

                            if (!this.isCurrentLiveEditor(editor)) {
                                return
                            }
                            editor.commands.setTextSelection(
                                afterReferencePos + 1,
                            )
                        }
                        const focusChain = editor
                            .chain()
                            .focus(false, { scrollIntoView: false })
                            .scrollIntoView()
                        if (!this.isCurrentLiveEditor(editor)) {
                            return
                        }
                        focusChain.run()
                    }
                }
                if (!this.isCurrentLiveEditor(editor)) {
                    return
                }
                editor.commands.focus(false, { scrollIntoView: false })
                this.captureCurrentSelection(editor)
                if (!this.isCurrentLiveEditor(editor)) {
                    return
                }
                editor.commands.scrollIntoView()
            })
        } catch (error) {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'Memex editor reference insertion failed',
                    errorClass: 'red',
                },
            })
            emitErrorToContentScript({
                logger: this.deps.services.logger,
                events: this.currentInputs.events,
                message: 'Could not insert the reference. Please try again.',
                errorCategory: 'red',
            })
        }
    }

    insertMentionFromEntity = async (params: {
        entity: ContentEntity & {
            searchChunkContext?: SearchChunkContext
        }
        editorRole: 'user' | 'assistant'
        rangeToDelete?: { from: number; to: number }
        insertWithNewParagraph?: boolean
    }) => {
        const { entity, editorRole, rangeToDelete, insertWithNewParagraph } =
            params

        const attrs: MemexReferenceStorageAttrs = {
            contentId: entity.id,
            searchChunkContext: entity.searchChunkContext
                ? JSON.stringify(entity.searchChunkContext)
                : undefined,
        }

        await this.insertReferenceContent(attrs, editorRole, {
            rangeToDelete,
            insertWithNewParagraph,
        })
    }

    insertTagReference = async (params: {
        tag: TagEntity
        editorRole: 'user' | 'assistant'
        rangeToDelete?: { from: number; to: number }
        insertWithNewParagraph?: boolean
    }) => {
        const { tag, editorRole, rangeToDelete, insertWithNewParagraph } =
            params
        const currentContentEntity = resolveCurrentContentEntity(
            this.deps.globalLogic.state,
        )

        if (!currentContentEntity?.id) {
            return
        }

        const attrs: MemexReferenceStorageAttrs = {
            contentId: currentContentEntity.id,
            tagId: tag.id,
        }

        await this.insertReferenceContent(attrs, editorRole, {
            rangeToDelete,
            insertWithNewParagraph,
        })
    }

    focus = (force?: boolean) => {
        const editor = this.getCurrentLiveEditor()
        if (!editor || !this.prepareEditorForImperativeFocus(editor, force)) {
            return
        }

        const selection = this.resolvePreferredFocusSelection(editor)
        if (!this.focusCurrentEditorView(editor)) {
            return
        }
        if (selection != null) {
            this.setCurrentEditorTextSelection(editor, selection)
        }
    }

    focusWithoutHostScroll = (force?: boolean) => {
        const editor = this.getCurrentLiveEditor()
        if (!editor || !this.prepareEditorForImperativeFocus(editor, force)) {
            return
        }

        const selection = this.resolvePreferredFocusSelection(editor)
        if (!this.focusCurrentEditorView(editor)) {
            return
        }
        if (selection != null) {
            this.setCurrentEditorTextSelection(editor, selection)
        }
        if (!this.isCurrentLiveEditor(editor)) {
            return
        }
        this.scrollCurrentSelectionIntoLocalContainers(editor)
    }

    focusEndWithoutHostScroll = (force?: boolean) => {
        const editor = this.getCurrentLiveEditor()
        if (!editor || !this.prepareEditorForImperativeFocus(editor, force)) {
            return
        }

        const endPos = this.getDocumentEndCursorPosition(editor)
        if (!this.focusCurrentEditorView(editor)) {
            return
        }
        this.setCurrentEditorTextSelection(editor, endPos)
        if (!this.isCurrentLiveEditor(editor)) {
            return
        }
        this.scrollCurrentSelectionIntoLocalContainers(editor)
    }

    private scrollCurrentSelectionIntoLocalContainers(editor: Editor) {
        requestAnimationFrame(() => {
            if (!this.isCurrentLiveEditor(editor)) {
                return
            }

            const selectionDom = editor.view.domAtPos(
                editor.state.selection.from,
            )
            const target =
                selectionDom.node instanceof HTMLElement
                    ? selectionDom.node
                    : selectionDom.node.parentElement

            scrollElementIntoLocalContainers(target ?? editor.view.dom)
        })
    }

    private resolvePreferredFocusSelection(
        editor: Editor,
    ): EditorSelectionRange | null {
        return this.isValidSelectionRange(editor, this.lastKnownSelection)
            ? this.lastKnownSelection
            : null
    }

    getEditorJSONState = () => {
        const doc = this.editor?.getJSON() || {
            type: 'doc',
            content: [],
        }
        return normalizeDocForStorage(doc)
    }

    getSelectedText = (): string => {
        const editor = this.getCurrentLiveEditor()
        const selection = editor?.state.selection
        if (
            !editor ||
            !(selection instanceof TextSelection) ||
            selection.empty
        ) {
            return ''
        }

        return editor.state.doc.textBetween(selection.from, selection.to, '\n')
    }

    insertVoiceProcessingPlaceholder = (params: {
        id: string
        label: string
    }): boolean => {
        const editor = this.getCurrentLiveEditor()
        if (!editor) {
            return false
        }

        const selection = this.resolveInsertionTarget(
            editor,
            this.lastKnownSelection ?? undefined,
        )
        return addVoiceProcessingPlaceholder(editor, {
            ...params,
            position: selection.to,
            replacementRange:
                selection.from < selection.to ? selection : undefined,
        })
    }

    replaceVoiceProcessingPlaceholder = (
        id: string,
        content: Content,
    ): boolean => {
        const editor = this.getCurrentLiveEditor()
        if (!editor) {
            return false
        }

        const position = getVoiceProcessingPlaceholderPosition(editor, id)
        if (position == null) {
            return false
        }

        const replacementRange = getVoiceProcessingReplacementRange(editor, id)
        const insertableContent = this.getInsertableContent(content)
        if (
            Array.isArray(insertableContent) &&
            insertableContent.length === 0
        ) {
            return false
        }
        const didInsert = this.runProgrammaticEditorMutation(editor, () =>
            editor.commands.insertContentAt(
                replacementRange ?? position,
                insertableContent,
            ),
        )
        if (!didInsert) {
            return false
        }

        removeVoiceProcessingPlaceholder(editor, id)
        return true
    }

    removeVoiceProcessingPlaceholder = (id: string): boolean => {
        const editor = this.getCurrentLiveEditor()
        return editor ? removeVoiceProcessingPlaceholder(editor, id) : false
    }

    getEditorHtmlState = (editorRole?: 'user' | 'assistant') => {
        if (!this.editor) return ''
        const doc = this.editor.getJSON() || { type: 'doc', content: [] }
        const normalized = normalizeDocForStorage(doc)
        const runtime = convertEditorContentToRuntime(
            this.currentInputs.context,
            normalized,
            editorRole ?? this.currentInputs.type ?? 'user',
            this.deps.globalLogic,
            this.deps.services.runtimeConfig,
            'settled',
            undefined,
            this.currentInputs.contentEntityResolver,
        ) as JSONContent
        return generateHTML(runtime, this.editor.extensionManager.extensions)
    }

    setContent = (content: Content) => {
        const editor = this.editor
        if (!editor) {
            return
        }

        this.runProgrammaticEditorMutation(editor, () => {
            editor.commands.setContent(content)
        })
    }

    addMention = async (
        mention: MemexReferenceStorageAttrs,
        editorRole?: 'user' | 'assistant',
        options?: AddMentionOptions,
    ) => {
        const initialEditor = this.getCurrentLiveEditor()
        if (!initialEditor) return
        const shouldAppendToEnd =
            options?.appendIfNotEditable === true && !initialEditor.isEditable
        if (!initialEditor.isEditable && this.currentInputs.editable) {
            initialEditor.setEditable(true)
        }
        if (!this.isCurrentLiveEditor(initialEditor)) {
            return
        }
        const resolvedEditorRole =
            editorRole ?? this.currentInputs.type ?? 'user'
        const currentSelection = this.captureCurrentSelection(initialEditor)
        const hadKnownSelection =
            this.isValidSelectionRange(initialEditor, currentSelection) &&
            !shouldAppendToEnd
        const insertionTarget = this.resolveInsertionTarget(
            initialEditor,
            hadKnownSelection
                ? (currentSelection ?? undefined)
                : this.getDocumentEndSelection(initialEditor),
        )
        const emptyParagraphTarget = hadKnownSelection
            ? insertionTarget
            : this.isMeaningfullyEmpty(initialEditor)
              ? this.resolveInsertionTarget(initialEditor)
              : undefined
        const emptyParagraphReplacementRange =
            emptyParagraphTarget == null
                ? null
                : (this.getEmptyParagraphReplacementRange(
                      initialEditor,
                      emptyParagraphTarget,
                  ) ??
                  (this.isMeaningfullyEmpty(initialEditor)
                      ? this.getMeaningfullyEmptyDocumentReplacementRange(
                            initialEditor,
                        )
                      : null))
        if (!this.isCurrentLiveEditor(initialEditor)) {
            return
        }

        await this.insertReferenceContent(mention, resolvedEditorRole, {
            rangeToDelete: emptyParagraphReplacementRange ?? undefined,
            insertionTarget,
            insertWithNewParagraph: true,
        })
        if (this.signal.aborted) return
        if (!hadKnownSelection) {
            const editor = this.getCurrentLiveEditor()
            if (editor == null || editor !== initialEditor) {
                return
            }

            this.runProgrammaticEditorMutation(editor, () => {
                if (!this.isCurrentLiveEditor(editor)) {
                    return
                }
                const endPos = Math.max(1, editor.state.doc.content.size - 1)
                const chain = editor
                    .chain()
                    .focus(false, { scrollIntoView: false })
                    .setTextSelection(endPos)
                    .scrollIntoView()
                if (!this.isCurrentLiveEditor(editor)) {
                    return
                }
                chain.run()
                this.captureCurrentSelection(editor)
            })
        }
    }

    appendContent = (htmlContent: string) => {
        if (!this.editor) return
        const editor = this.editor

        this.runProgrammaticEditorMutation(editor, () => {
            const content =
                this.convertSimpleHtmlToParagraphContent(htmlContent)
            if (Array.isArray(content) && content.length === 0) {
                return
            }
            const endPos = editor.state.doc.content.size
            editor
                .chain()
                .focus(false, { scrollIntoView: false })
                .setTextSelection(endPos)
                .insertContent(content)
                .command(({ tr, dispatch }) => {
                    if (dispatch) {
                        const pos = tr.selection.to
                        tr.setSelection(TextSelection.create(tr.doc, pos))
                    }
                    return true
                })
                .run()
        })
    }

    appendStructuredContent = (content: Content) => {
        if (!this.editor) return
        const editor = this.editor

        this.runProgrammaticEditorMutation(editor, () => {
            const endPos = editor.state.doc.content.size
            editor
                .chain()
                .focus(false, { scrollIntoView: false })
                .setTextSelection(endPos)
                .insertContent(
                    this.currentInputs.context === 'agent-chat'
                        ? this.getInsertableContent(
                              this.toRuntimeContent(content),
                          )
                        : content,
                )
                .command(({ tr, dispatch }) => {
                    if (dispatch) {
                        const pos = tr.selection.to
                        tr.setSelection(TextSelection.create(tr.doc, pos))
                    }
                    return true
                })
                .run()
        })
    }

    insertStructuredContentAtCursor = (
        content: Content,
        options?: { startOnNewLine?: boolean },
    ) => {
        if (!this.editor) {
            return
        }
        const editor = this.editor

        this.runProgrammaticEditorMutation(editor, () => {
            const insertableContent = this.getInsertableContent(
                this.currentInputs.context === 'agent-chat'
                    ? this.toRuntimeContent(content)
                    : content,
            )
            if (
                Array.isArray(insertableContent) &&
                insertableContent.length === 0
            ) {
                return
            }

            const insertionTarget = this.resolveInsertionTarget(editor)
            const shouldInsertNewLine =
                options?.startOnNewLine &&
                !this.isAtStartOfTextBlock(editor, insertionTarget)

            const chain = editor.chain().focus()
            if (insertionTarget.from === insertionTarget.to) {
                chain.setTextSelection(insertionTarget.from)
            } else {
                chain.setTextSelection(insertionTarget)
            }

            if (shouldInsertNewLine) {
                chain.enter()
            }

            chain
                .insertContent(insertableContent)
                .command(({ tr, dispatch }) => {
                    if (dispatch) {
                        const pos = tr.selection.to
                        tr.setSelection(TextSelection.create(tr.doc, pos))
                    }
                    return true
                })
                .run()

            this.captureCurrentSelection(editor)
        })
    }

    appendText = (text: string) => {
        if (!this.editor || text.length === 0) {
            return
        }
        this.appendStructuredContent({
            type: 'text',
            text,
        })
    }

    clearContent = () => {
        const editor = this.editor
        if (!editor) {
            return
        }

        this.runProgrammaticEditorMutation(editor, () => {
            editor.commands.clearContent()
        })
    }

    onBlur = () => {
        this.editor?.commands.blur()
    }

    isEmpty = () => {
        return this.isMeaningfullyEmpty()
    }

    isEditable = () => {
        if (!this.editor) return false
        return this.editor.isEditable
    }

    getEditorId = () => this.currentInputs.editorId

    updateReferenceNodeAttrs(
        contentId: string,
        updates: Record<string, unknown>,
    ) {
        const editor = this.editor
        if (!editor) {
            return
        }
        editor.commands.command(({ tr, state, dispatch }) => {
            let didUpdate = false
            state.doc.descendants((node, pos) => {
                const nodeType = node.type.name
                if (
                    (nodeType === 'memex-block-reference' ||
                        nodeType === 'memex-inline-reference') &&
                    node.attrs?.contentId === contentId
                ) {
                    tr.setNodeMarkup(pos, undefined, {
                        ...node.attrs,
                        ...updates,
                    })
                    didUpdate = true
                    return false
                }
                return true
            })
            if (didUpdate && dispatch) {
                dispatch(tr)
            }
            return didUpdate
        })
    }

    insertAndUploadImage = async (params: {
        file: File
        insertAt?: number
        originalUrl?: string
    }) => {
        const editor = this.editor
        if (!editor || !this.deps?.bgModules) {
            return
        }

        const isChatComposer = this.currentInputs.context === 'agent-chat'
        const insertion = isChatComposer
            ? captureComposerAttachmentInsertion(
                  editor,
                  params.insertAt == null
                      ? editor.state.selection
                      : { from: params.insertAt, to: params.insertAt },
              )
            : null

        let imageId: ContentEntity['id']
        try {
            imageId =
                await this.deps.bgModules.pageInteractions.generateContentId()
        } catch (error) {
            insertion?.dispose()
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'Memex editor image reference creation failed',
                    errorClass: 'red',
                },
            })
            emitErrorToContentScript({
                logger: this.deps.services.logger,
                events: this.currentInputs.events,
                message: 'Could not insert the image. Please try again.',
                errorCategory: 'red',
            })
            return
        }

        if (!this.isCurrentLiveEditor(editor)) {
            insertion?.dispose()
            return
        }

        const localObjectUrl = this.deps.services.browserFile.createObjectUrl(
            params.file,
        )
        const releaseObjectUrl = this.registerCleanup(() =>
            this.deps.services.browserFile.revokeObjectUrl(localObjectUrl),
        )

        const imageReferenceNode = {
            type: isChatComposer
                ? 'memex-inline-reference'
                : 'memex-block-reference',
            attrs: {
                contentId: imageId,
                referenceType: 'image',
                renderType: isChatComposer ? 'small' : 'big',
                imageUrl: localObjectUrl,
                comment: '',
            },
        }

        if (insertion) {
            if (!insertion.insert([imageReferenceNode])) {
                releaseObjectUrl()
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error: new Error(
                        'The image insertion selection is no longer available',
                    ),
                    options: {
                        context:
                            'Memex editor image reference insertion failed',
                        errorClass: 'red',
                    },
                })
                emitErrorToContentScript({
                    logger: this.deps.services.logger,
                    events: this.currentInputs.events,
                    message:
                        'Could not insert the image at the original cursor position.',
                    errorCategory: 'red',
                })
                return
            }
        } else if (typeof params.insertAt === 'number') {
            editor
                .chain()
                .focus()
                .insertContentAt(params.insertAt, imageReferenceNode)
                .command(({ tr, dispatch }) => {
                    if (dispatch) {
                        const $pos = tr.doc.resolve(tr.selection.to)
                        tr.setSelection(TextSelection.near($pos, 1))
                    }
                    return true
                })
                .run()
        } else {
            editor
                .chain()
                .focus()
                .insertContent(imageReferenceNode)
                .command(({ tr, dispatch }) => {
                    if (dispatch) {
                        const $pos = tr.doc.resolve(tr.selection.to)
                        tr.setSelection(TextSelection.near($pos, 1))
                    }
                    return true
                })
                .run()
        }

        try {
            await this.deps.globalLogic.uploadImage({
                imageId,
                file: params.file,
                description: '',
                originalUrl: params.originalUrl,
                isReference: true,
            })

            if (!this.isCurrentLiveEditor(editor)) {
                return
            }

            const userId = this.deps.globalLogic.state.user?.id
            this.updateReferenceNodeAttrs(imageId, {
                imageUrl: userId
                    ? getPublicImageUrl(
                          { userId, imageId },
                          this.deps.services.runtimeConfig,
                      )
                    : null,
                referenceType: 'image',
                renderType: 'big',
            })
            releaseObjectUrl()
        } catch (error) {
            if (!this.isCurrentLiveEditor(editor)) {
                return
            }
            this.updateReferenceNodeAttrs(imageId, {
                imageUrl: null,
                comment: 'Upload failed',
            })
            releaseObjectUrl()
        }
    }

    insertImageFromBase64 = async (imageBase64: string) => {
        if (!this.editor) return

        const dataUrl = imageBase64
        const matches = dataUrl.match(/^data:([^;]+);base64,(.+)$/)
        if (!matches) {
            return
        }

        const mimeType = matches[1]
        const base64Data = matches[2]

        const binary = atob(base64Data)
        const len = binary.length
        const bytes = new Uint8Array(len)
        for (let i = 0; i < len; i++) {
            bytes[i] = binary.charCodeAt(i)
        }
        const blob = new Blob([bytes], { type: mimeType })
        const file = new File([blob], `screenshot-${Date.now()}.jpg`, {
            type: mimeType,
        })

        this.editor.chain().focus().run()
        const currentPos = this.editor.state.selection.anchor
        await this.insertAndUploadImage({
            file,
            insertAt: currentPos,
        })
    }

    trimEditorContent = trimEditorContent
}
