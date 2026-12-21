import type {
    ContentTypeRenderParams,
    ContentTypeRenderSpec,
} from './render-spec'
import { ExtUIContextType } from '@/ui-scripts/types'
import { type MemexContentEntityResolver } from '@/ui-scripts/content-entity-resolver'
import type { EditorConfirmEditOptions } from '@/features/dashboard/types'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import { ContentEntity } from '@app/common/features/page-interactions/types'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    AnnotationEntity,
    getContentEntityReferenceIds,
} from '@app/common/features/page-interactions/types'
import { useLogic } from '@/features/core/logic/use-logic'
import type React from 'react'
import { useLayoutEffect } from 'react'
import type { MemexEditorRef } from '@/features/editor/types'
import { AnnotationEditor } from '@/features/annotations/ui/annotation-editor'
import { MemexStaticContent } from '@/ui-scripts/ui-capabilities'
import { getCanonicalContentEntityId } from '@/ui-scripts/content-entity-cache'
import { useUIContext } from '@/ui-scripts/context-provider'
import { getSafeJsonContent } from '../utils/safe-content'
import { resolveEntityFromCache } from '../result-cards/logic'
import {
    useBrowseResultReferenceCache,
    useSearchResultDetails,
} from '../result-cards/search-result-details'
import { getAnnotationResultContentReadinessKey } from '../result-cards/utils/top-level-helpers'
import {
    getAnnotationEditorReferenceIds,
    mergeReferenceIds,
} from '../result-cards/utils/annotation-reference-helpers'
import {
    EDITABLE_DOCUMENT_CLASS_NAME,
    FOLDED_SELECTOR_CLAMP_CLASS_NAME,
    FOLDED_TEXT_CLAMP_CLASS_NAME,
    READ_ONLY_DOCUMENT_CLASS_NAME,
} from './annotation-document-class-names'
import { AnnotationContentLogic } from './annotation-content-logic'
export {
    RowMediaPlaceholder,
    TweetAuthorMediaPlaceholder,
} from './row-media-placeholders'

const STABLE_NOOP = () => {}
export type AnnotationPreviewBlockKind = 'text' | 'selector' | 'mixed'
export type AnnotationPreviewBlock = {
    kind: AnnotationPreviewBlockKind
    content: JSONContent
    plainText: string
    isInternallyClamped: boolean
}
type AnnotationPreviewBlockCandidate = {
    index: number
    order: number
    previewBlock: AnnotationPreviewBlock
}
export type AnnotationPreviewModel = {
    visibleBlocks: AnnotationPreviewBlock[]
    hiddenBlockCount: number
    hasInternallyClampedBlock: boolean
    shouldUseAnnotationShrinkOverlay: boolean
    profile: 'plain-text' | 'highlight-note' | 'multi-block' | 'with-reference'
}
const ANNOTATION_PREVIEW_VISIBLE_BLOCK_COUNT = 2
const ANNOTATION_PREVIEW_COLLAPSED_LINES = 4
const ANNOTATION_PREVIEW_ESTIMATED_CHARS_PER_LINE = 62
const isAnnotationJsonNode = (value: unknown): value is JSONContent =>
    value != null && typeof value === 'object'
const getAnnotationJsonChildren = (node: JSONContent): JSONContent[] =>
    Array.isArray(node.content) ? node.content.filter(isAnnotationJsonNode) : []
const getTrimmedTextValue = (value: unknown): string =>
    typeof value === 'string' ? value.trim() : ''
const isMeaningfulAnnotationJsonNode = (node: JSONContent): boolean => {
    if (getTrimmedTextValue(node.text).length > 0) {
        return true
    }
    if (
        node.type === 'memex-reference' ||
        node.type === 'memex-block-reference' ||
        node.type === 'image'
    ) {
        return true
    }
    return getAnnotationJsonChildren(node).some(isMeaningfulAnnotationJsonNode)
}
const trimMeaningfulAnnotationBlocks = (
    blocks: JSONContent[],
): JSONContent[] => {
    const firstMeaningfulIndex = blocks.findIndex(
        isMeaningfulAnnotationJsonNode,
    )
    if (firstMeaningfulIndex < 0) {
        return []
    }
    let lastMeaningfulIndex = blocks.length - 1
    while (
        lastMeaningfulIndex >= firstMeaningfulIndex &&
        !isMeaningfulAnnotationJsonNode(blocks[lastMeaningfulIndex])
    ) {
        lastMeaningfulIndex -= 1
    }
    return blocks.slice(firstMeaningfulIndex, lastMeaningfulIndex + 1)
}
const isAnnotationReferenceNode = (node: JSONContent): boolean =>
    node.type === 'memex-reference' || node.type === 'memex-block-reference'
const getAnnotationReferenceNodeIds = (node: JSONContent): string[] => {
    if (!isAnnotationReferenceNode(node) || node.attrs == null) {
        return []
    }
    const attrs = node.attrs as Record<string, unknown>
    const ids = [
        attrs.contentId,
        attrs.content_id,
        attrs.selectorId,
        attrs.selector_id,
    ]
    return ids.filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0,
    )
}
const collectAnnotationText = (node: JSONContent): string => {
    if (node.type === 'hardBreak') {
        return '\n'
    }
    const textParts: string[] = []
    const nodeText = getTrimmedTextValue(node.text)
    if (nodeText.length > 0) {
        textParts.push(nodeText)
    }
    for (const child of getAnnotationJsonChildren(node)) {
        const childText = collectAnnotationText(child)
        if (childText.length > 0) {
            textParts.push(childText)
        }
    }
    return textParts.reduce((combinedText, textPart) => {
        if (combinedText.length === 0) {
            return textPart
        }
        if (textPart === '\n') {
            return `${combinedText}\n`
        }
        if (combinedText.endsWith('\n')) {
            return `${combinedText}${textPart}`
        }
        return `${combinedText} ${textPart}`
    }, '')
}
const collectAnnotationSelectorText = ({
    node,
    contentEntitiesById,
}: {
    node: JSONContent
    contentEntitiesById: Record<string, ContentEntity>
}): string => {
    const textParts: string[] = []
    for (const referenceId of getAnnotationReferenceNodeIds(node)) {
        const referencedEntity = resolveEntityFromCache(
            contentEntitiesById,
            referenceId,
        )
        if (
            referencedEntity?.type === 'selector' &&
            (referencedEntity.selector_type === 'text_selector' ||
                referencedEntity.selector_type === 'text_chunk' ||
                referencedEntity.selector_type === 'image_description')
        ) {
            textParts.push(referencedEntity.quote)
        }
    }
    for (const child of getAnnotationJsonChildren(node)) {
        const childText = collectAnnotationSelectorText({
            node: child,
            contentEntitiesById,
        })
        if (childText.length > 0) {
            textParts.push(childText)
        }
    }
    return textParts.join(' ')
}
const containsAnnotationReferenceNode = (node: JSONContent): boolean =>
    isAnnotationReferenceNode(node) ||
    getAnnotationJsonChildren(node).some(containsAnnotationReferenceNode)
const getContentEntityIdentityIds = (
    contentEntitiesById: Record<string, ContentEntity>,
    contentEntityId?: string | null,
): Set<string> => {
    const trimmedContentEntityId = contentEntityId?.trim()
    if (!trimmedContentEntityId) {
        return new Set()
    }
    const contentEntity = resolveEntityFromCache(
        contentEntitiesById,
        trimmedContentEntityId,
    )
    return new Set(
        [
            trimmedContentEntityId,
            getCanonicalContentEntityId(contentEntity),
        ].filter((id): id is string => Boolean(id)),
    )
}
const isReferenceToCurrentContentEntity = ({
    contentEntitiesById,
    currentContentEntityId,
    referenceContentId,
}: {
    contentEntitiesById: Record<string, ContentEntity>
    currentContentEntityId?: string | null
    referenceContentId?: string | null
}): boolean => {
    const currentIds = getContentEntityIdentityIds(
        contentEntitiesById,
        currentContentEntityId,
    )
    if (currentIds.size === 0) {
        return false
    }
    const referencedIds = getContentEntityIdentityIds(
        contentEntitiesById,
        referenceContentId,
    )
    return [...referencedIds].some((id) => currentIds.has(id))
}
const hasVisibleAnnotationPreviewContent = ({
    node,
    contentEntitiesById,
    currentContentEntityId,
}: {
    node: JSONContent
    contentEntitiesById: Record<string, ContentEntity>
    currentContentEntityId?: string | null
}): boolean => {
    if (getTrimmedTextValue(node.text).length > 0 || node.type === 'image') {
        return true
    }
    if (isAnnotationReferenceNode(node)) {
        const referenceIds = getAnnotationReferenceNodeIds(node)
        return !referenceIds.some((referenceId) =>
            isReferenceToCurrentContentEntity({
                contentEntitiesById,
                currentContentEntityId,
                referenceContentId: referenceId,
            }),
        )
    }
    return getAnnotationJsonChildren(node).some((child) =>
        hasVisibleAnnotationPreviewContent({
            node: child,
            contentEntitiesById,
            currentContentEntityId,
        }),
    )
}
const stripAnnotationPlainTextNodes = (
    node: JSONContent,
): JSONContent | null => {
    if (getTrimmedTextValue(node.text).length > 0) {
        return null
    }
    if (
        isAnnotationReferenceNode(node) ||
        node.type === 'image' ||
        node.type === 'hardBreak'
    ) {
        return node
    }
    const children = getAnnotationJsonChildren(node)
        .map(stripAnnotationPlainTextNodes)
        .filter((child): child is JSONContent => child != null)
    if (children.length === 0) {
        return null
    }
    return {
        ...node,
        content: children,
    }
}
const stripAnnotationMediaNodes = (node: JSONContent): JSONContent | null => {
    if (isAnnotationReferenceNode(node) || node.type === 'image') {
        return null
    }
    if (node.content == null) {
        return node
    }
    return {
        ...node,
        content: node.content
            .map(stripAnnotationMediaNodes)
            .filter((child): child is JSONContent => child != null),
    }
}
const estimateAnnotationPreviewLineCount = (text: string): number => {
    const normalizedText = text.trim()
    if (normalizedText.length === 0) {
        return 0
    }
    return normalizedText.split(/\r?\n/).reduce((lineCount, line) => {
        return (
            lineCount +
            Math.max(
                1,
                Math.ceil(
                    line.trim().length /
                        ANNOTATION_PREVIEW_ESTIMATED_CHARS_PER_LINE,
                ),
            )
        )
    }, 0)
}
const splitInlineContentIntoLines = (
    content: JSONContent[] | undefined,
): JSONContent[][] => {
    if (!Array.isArray(content)) {
        return []
    }
    const lines: JSONContent[][] = [[]]
    for (const node of content) {
        if (node.type === 'hardBreak') {
            lines.push([])
            continue
        }
        lines[lines.length - 1]?.push(node)
    }
    return lines
}
const stripMarkdownBlockquoteMarkerFromLine = (
    line: JSONContent[],
): {
    isBlockquote: boolean
    content: JSONContent[]
} => {
    let markerStripped = false
    const nextLine = line.map((node) => {
        if (markerStripped || typeof node.text !== 'string') {
            return node
        }
        const strippedText = node.text.replace(/^>\s?/, '')
        if (strippedText === node.text) {
            return node
        }
        markerStripped = true
        return {
            ...node,
            text: strippedText,
        }
    })
    return {
        isBlockquote: markerStripped,
        content: nextLine,
    }
}
const splitMarkdownBlockquoteParagraph = (
    block: JSONContent,
): JSONContent[] | null => {
    const lines = splitInlineContentIntoLines(block.content)
    if (lines.length === 0) {
        return null
    }
    const parsedLines = lines.map(stripMarkdownBlockquoteMarkerFromLine)
    if (!parsedLines.some((line) => line.isBlockquote)) {
        return null
    }
    const outputBlocks: JSONContent[] = []
    let pendingBlockquoteParagraphs: JSONContent[] = []
    const flushBlockquote = () => {
        if (pendingBlockquoteParagraphs.length === 0) {
            return
        }
        outputBlocks.push({
            type: 'blockquote',
            content: pendingBlockquoteParagraphs,
        })
        pendingBlockquoteParagraphs = []
    }
    for (const line of parsedLines) {
        const paragraph = {
            ...block,
            content: line.content,
        }
        if (line.isBlockquote) {
            pendingBlockquoteParagraphs.push(paragraph)
            continue
        }
        flushBlockquote()
        outputBlocks.push(paragraph)
    }
    flushBlockquote()
    return outputBlocks
}
const renderMarkdownBlockquotesInReadOnlyContent = (
    content: unknown,
): unknown => {
    if (!isAnnotationJsonNode(content)) {
        return content
    }
    const blocks = getAnnotationJsonChildren(content)
    if (blocks.length === 0) {
        return content
    }
    let changed = false
    const nextBlocks = blocks.flatMap((block) => {
        if (block.type !== 'paragraph') {
            return [block]
        }
        const splitBlocks = splitMarkdownBlockquoteParagraph(block)
        if (splitBlocks == null) {
            return [block]
        }
        changed = true
        return splitBlocks
    })
    return changed
        ? {
              ...content,
              content: nextBlocks,
          }
        : content
}
const getAnnotationPreviewBlockKind = ({
    block,
    contentEntitiesById,
}: {
    block: JSONContent
    contentEntitiesById: Record<string, ContentEntity>
}): AnnotationPreviewBlockKind => {
    const hasReference = containsAnnotationReferenceNode(block)
    const hasText = collectAnnotationText(block).trim().length > 0
    if (hasReference && hasText) {
        return 'mixed'
    }
    if (hasReference) {
        return 'selector'
    }
    return 'text'
}
const buildAnnotationPreviewBlock = ({
    block,
    contentEntitiesById,
    kind,
    plainText,
}: {
    block: JSONContent
    contentEntitiesById: Record<string, ContentEntity>
    kind?: AnnotationPreviewBlockKind
    plainText?: string
}): AnnotationPreviewBlock => {
    const selectorText = collectAnnotationSelectorText({
        node: block,
        contentEntitiesById,
    })
    const text = plainText ?? collectAnnotationText(block)
    const blockKind =
        kind ??
        getAnnotationPreviewBlockKind({
            block,
            contentEntitiesById,
        })
    const isInternallyClamped =
        estimateAnnotationPreviewLineCount(
            [selectorText, text].filter(Boolean).join('\n'),
        ) > ANNOTATION_PREVIEW_COLLAPSED_LINES
    return {
        kind: blockKind,
        content: {
            type: 'doc',
            content: [block],
        },
        plainText: text,
        isInternallyClamped,
    }
}
const buildAnnotationPreviewBlockCandidates = ({
    block,
    index,
    contentEntitiesById,
}: {
    block: JSONContent
    index: number
    contentEntitiesById: Record<string, ContentEntity>
}): AnnotationPreviewBlockCandidate[] => {
    const kind = getAnnotationPreviewBlockKind({
        block,
        contentEntitiesById,
    })
    const plainText = collectAnnotationText(block)
    if (kind === 'text') {
        return plainText.trim().length > 0
            ? [
                  {
                      index,
                      order: 0,
                      previewBlock: buildAnnotationPreviewBlock({
                          block,
                          contentEntitiesById,
                          kind: 'text',
                          plainText,
                      }),
                  },
              ]
            : []
    }
    if (kind === 'selector') {
        return [
            {
                index,
                order: 0,
                previewBlock: buildAnnotationPreviewBlock({
                    block,
                    contentEntitiesById,
                    kind: 'selector',
                    plainText: '',
                }),
            },
        ]
    }
    const candidates: AnnotationPreviewBlockCandidate[] = []
    const referenceOnlyBlock = stripAnnotationPlainTextNodes(block)
    if (referenceOnlyBlock != null) {
        candidates.push({
            index,
            order: 0,
            previewBlock: buildAnnotationPreviewBlock({
                block: referenceOnlyBlock,
                contentEntitiesById,
                kind: 'selector',
                plainText: '',
            }),
        })
    }
    const textOnlyBlock = stripAnnotationMediaNodes(block)
    if (textOnlyBlock != null && plainText.trim().length > 0) {
        candidates.push({
            index,
            order: 1,
            previewBlock: buildAnnotationPreviewBlock({
                block: textOnlyBlock,
                contentEntitiesById,
                kind: 'text',
                plainText,
            }),
        })
    }
    return candidates
}
const selectVisibleAnnotationPreviewBlockCandidates = (
    previewBlockCandidates: AnnotationPreviewBlockCandidate[],
): AnnotationPreviewBlockCandidate[] => {
    const firstTextCandidateIndex = previewBlockCandidates.findIndex(
        ({ previewBlock }) => previewBlock.kind === 'text',
    )
    if (firstTextCandidateIndex < 0) {
        return previewBlockCandidates.slice(
            0,
            ANNOTATION_PREVIEW_VISIBLE_BLOCK_COUNT,
        )
    }
    const leadingReferenceCandidates = previewBlockCandidates
        .slice(0, firstTextCandidateIndex)
        .filter(
            ({ previewBlock }) =>
                previewBlock.kind === 'selector' ||
                previewBlock.kind === 'mixed',
        )
    return [
        ...leadingReferenceCandidates,
        previewBlockCandidates[firstTextCandidateIndex],
    ]
}
export const getAnnotationPreviewModel = ({
    annotationContent,
    contentEntitiesById,
}: {
    annotationContent: unknown
    contentEntitiesById: Record<string, ContentEntity>
}): AnnotationPreviewModel | null => {
    if (!isAnnotationJsonNode(annotationContent)) {
        return null
    }
    const meaningfulBlocks = trimMeaningfulAnnotationBlocks(
        getAnnotationJsonChildren(annotationContent),
    )
    if (meaningfulBlocks.length === 0) {
        return null
    }
    const textOnlyBlocks = meaningfulBlocks
        .map((block) => ({
            block,
            kind: getAnnotationPreviewBlockKind({
                block,
                contentEntitiesById,
            }),
            plainText: collectAnnotationText(block),
        }))
        .filter(({ plainText }) => plainText.trim().length > 0)
    const shouldRenderAsSingleTextPreview =
        textOnlyBlocks.length === meaningfulBlocks.length &&
        textOnlyBlocks.every(({ kind }) => kind === 'text')
    if (shouldRenderAsSingleTextPreview && textOnlyBlocks.length > 0) {
        const plainText = textOnlyBlocks
            .map(({ plainText }) => plainText.trim())
            .join('\n\n')
        const previewBlock = buildAnnotationPreviewBlock({
            block: textOnlyBlocks[0].block,
            contentEntitiesById,
            kind: 'text',
            plainText,
        })
        return {
            visibleBlocks: [previewBlock],
            hiddenBlockCount: 0,
            hasInternallyClampedBlock: previewBlock.isInternallyClamped,
            shouldUseAnnotationShrinkOverlay: previewBlock.isInternallyClamped,
            profile: 'plain-text',
        }
    }
    const previewBlockCandidates = meaningfulBlocks.flatMap((block, index) =>
        buildAnnotationPreviewBlockCandidates({
            block,
            index,
            contentEntitiesById,
        }),
    )
    const selectedPreviewBlockCandidates =
        selectVisibleAnnotationPreviewBlockCandidates(previewBlockCandidates)
    const hiddenBlockCount = Math.max(
        0,
        previewBlockCandidates.length - selectedPreviewBlockCandidates.length,
    )
    const visibleBlocks = selectedPreviewBlockCandidates.map(
        ({ previewBlock }) => previewBlock,
    )
    const hasInternallyClampedBlock = visibleBlocks.some(
        (block) => block.isInternallyClamped,
    )
    const [firstBlock, secondBlock] = visibleBlocks
    const profile =
        visibleBlocks.length === 1 && firstBlock?.kind === 'text'
            ? 'plain-text'
            : hiddenBlockCount > 0
              ? 'multi-block'
              : firstBlock?.kind === 'selector' && secondBlock?.kind === 'text'
                ? 'highlight-note'
                : 'with-reference'
    return {
        visibleBlocks,
        hiddenBlockCount,
        hasInternallyClampedBlock,
        shouldUseAnnotationShrinkOverlay:
            hiddenBlockCount > 0 || hasInternallyClampedBlock,
        profile,
    }
}
export type ResultCardAnnotationHydrationState =
    | 'idle'
    | 'running'
    | 'success'
    | 'partial-error'
type ShrinkableTextBodyRenderProps = {
    textBodyRef?: React.Ref<HTMLDivElement>
    isTextBodyClamped?: boolean
    isPreviewCollapsed?: boolean
    collapsedTextLines?: number
}
export const AnnotationContent = ({
    entity,
    query = '',
    contentEntitiesById: scopedContentEntities,
    referencesByContentEntityId,
    currentUserId,
    readOnlyEditorRuntime,
    contentEntityResolver,
    currentContentEntityId,
    annotationHydrationState: scopedHydrationState = 'settled',
    editable = false,
    editorId,
    editorRef,
    composerFooter,
    onConfirm,
    onCancel,
    onContentReadyForShrinkMeasurement,
    onShrinkMeasurementPending,
    contentReadinessKey,
    onAnnotationContentReady,
    textBodyRef,
    isPreviewCollapsed = false,
    previewModel: scopedPreviewModel = null,
}: {
    entity: AnnotationEntity
    query?: string
    contentEntitiesById: Record<string, ContentEntity>
    referencesByContentEntityId: ExtUIContextType['globalState']['referencesByContentEntityId']
    currentUserId?: string
    readOnlyEditorRuntime?: ExtUIContextType
    contentEntityResolver?: MemexContentEntityResolver
    currentContentEntityId?: string
    annotationHydrationState?: ResultCardAnnotationHydrationState | 'settled'
    editable?: boolean
    editorId?: string
    editorRef?: React.Ref<MemexEditorRef>
    composerFooter?: React.ReactNode
    onConfirm?: (options?: EditorConfirmEditOptions) => void
    onCancel?: () => void
    onContentReadyForShrinkMeasurement?: () => void
    onShrinkMeasurementPending?: () => void
    contentReadinessKey: string
    onAnnotationContentReady?: (readinessKey: string) => void
    previewModel?: AnnotationPreviewModel | null
} & ShrinkableTextBodyRenderProps) => {
    const { cache, onLayoutChange, isBrowseResult } =
        useBrowseResultReferenceCache()
    const { contentId, state: details } = useSearchResultDetails()
    const context = useUIContext()
    const annotationHydrationState =
        isBrowseResult && contentId != null
            ? (details.browseReferenceStateByContentEntityId[contentId] ??
              'success')
            : scopedHydrationState
    const hydratedAnnotationEntity = resolveEntityFromCache(
        scopedContentEntities,
        entity.id,
    )
    const annotationEntity =
        hydratedAnnotationEntity?.type === 'annotation'
            ? (hydratedAnnotationEntity as AnnotationEntity)
            : entity
    const references =
        (isBrowseResult
            ? cache.referencesByContentEntityId[annotationEntity.id]
            : undefined) ?? referencesByContentEntityId[annotationEntity.id]
    const relatedContentIds = getContentEntityReferenceIds(
        references?.contentEntityIds,
    )
    const editorReferenceIds = getAnnotationEditorReferenceIds(
        annotationEntity.content,
    )
    const inlineReferenceIds = mergeReferenceIds(
        relatedContentIds,
        editorReferenceIds,
    )
    const contentEntitiesById = { ...scopedContentEntities }
    if (isBrowseResult) {
        for (const id of inlineReferenceIds) {
            const reference = cache.contentEntities[id]
            if (reference == null) continue
            contentEntitiesById[id] = reference
            const target =
                reference.type === 'selector' && reference.target_id != null
                    ? cache.contentEntities[reference.target_id]
                    : undefined
            if (target != null) contentEntitiesById[target.id] = target
        }
    }
    const previewModel = isBrowseResult
        ? getAnnotationPreviewModel({
              annotationContent: annotationEntity.content,
              contentEntitiesById,
          })
        : scopedPreviewModel
    const hasInlineReferences = inlineReferenceIds.length > 0
    const requiredInlineReferenceIds = inlineReferenceIds.filter(
        (referenceId) =>
            annotationHydrationState === 'running' ||
            relatedContentIds.includes(referenceId),
    )
    const unresolvedInlineReferenceIds = requiredInlineReferenceIds.filter(
        (referenceId) =>
            resolveEntityFromCache(contentEntitiesById, referenceId) == null,
    )
    const shouldWaitForReferencedContent =
        hasInlineReferences &&
        unresolvedInlineReferenceIds.length > 0 &&
        (annotationHydrationState === 'idle' ||
            annotationHydrationState === 'running' ||
            annotationHydrationState === 'partial-error')
    const annotationReferenceResolutionState = shouldWaitForReferencedContent
        ? 'loading'
        : 'settled'
    const baseEditorId = editorId ?? `search-annotation-${annotationEntity.id}`
    const editorDisplayContent =
        editable === true
            ? annotationEntity.content
            : renderMarkdownBlockquotesInReadOnlyContent(
                  annotationEntity.content,
              )
    // Keys the live editor, which only editing builds. Loading references do
    // not build a new one: it follows them in place through
    // `referenceResolutionState` and the content cache.
    const editorLifecycleKey = editable
        ? `${annotationEntity.id}|editing`
        : `${annotationEntity.id}|${annotationEntity.updated_at ?? ''}`
    // Effect: updates this card's virtual height when fetched references fill its note preview.
    useLayoutEffect(() => {
        if (hasInlineReferences && !shouldWaitForReferencedContent)
            onLayoutChange?.()
    }, [
        hasInlineReferences,
        onLayoutChange,
        // oxlint-disable-next-line react/exhaustive-effect-dependencies -- new references change the height of the note
        references,
        shouldWaitForReferencedContent,
    ])
    const logicInputs1: ConstructorParameters<
        typeof AnnotationContentLogic
    >[0]['initialInputs'] = {
        editable,
        editorLifecycleKey,
        contentReadinessKey,
        shouldWaitForReferencedContent,
        hasInlineReferences,
        onAnnotationContentReady,
        onContentReadyForShrinkMeasurement,
        onShrinkMeasurementPending,
    }
    const { logic: annotationContentLogic } = useLogic({
        LogicClass: AnnotationContentLogic,
        deps: {},
        inputs: logicInputs1,
    })
    const { setMeasureScopeElement } = annotationContentLogic
    const content = getSafeJsonContent(editorDisplayContent)
    const renderStaticContent = (
        staticEditorId: string,
        staticContent: ReturnType<typeof getSafeJsonContent>,
    ) => (
        <MemexStaticContent
            runtime={
                isBrowseResult ? context : (readOnlyEditorRuntime ?? context)
            }
            context="notes"
            contentEntityResolver={contentEntityResolver}
            editorId={staticEditorId}
            content={staticContent}
            highlightQuery={query}
            referenceResolutionState={annotationReferenceResolutionState}
            assetUserId={
                readOnlyEditorRuntime != null ? currentUserId : undefined
            }
            currentContentEntityId={currentContentEntityId}
        />
    )
    // A note shows statically until someone edits it: the live editor costs
    // far more to mount, and cards mount on every scroll.
    const noteBody = editable ? (
        <AnnotationEditor
            key={`${baseEditorId}:${editorLifecycleKey}`}
            ref={editorRef}
            runtime={context}
            contentEntityResolver={contentEntityResolver}
            editorId={baseEditorId}
            content={content}
            onConfirm={onConfirm ?? STABLE_NOOP}
            onFocus={STABLE_NOOP}
            editable
            composerFooter={composerFooter}
            onCancel={onCancel ?? STABLE_NOOP}
            focusWhenReady={false}
            highlightQuery={query}
            referenceResolutionState={annotationReferenceResolutionState}
            assetUserId={currentUserId}
            currentContentEntityId={currentContentEntityId}
            onInitialDisplayReady={
                annotationContentLogic.handleEditorInitialDisplayReady
            }
        />
    ) : (
        renderStaticContent(baseEditorId, content)
    )
    // Folded, a long note shows each highlight and its note text cut to
    // four lines that fade out, so the note stays visible under a long
    // highlight. Unfolded shows everything.
    const shouldRenderFoldedPreview =
        !editable &&
        isPreviewCollapsed &&
        previewModel != null &&
        previewModel.shouldUseAnnotationShrinkOverlay
    const foldedPreviewBody =
        shouldRenderFoldedPreview && previewModel.profile === 'plain-text' ? (
            <div
                className={cn(
                    'min-w-0',
                    previewModel.hasInternallyClampedBlock &&
                        FOLDED_TEXT_CLAMP_CLASS_NAME,
                )}
            >
                {noteBody}
            </div>
        ) : shouldRenderFoldedPreview ? (
            <div className="flex min-w-0 flex-col">
                {previewModel.visibleBlocks.map((block, index) => (
                    <div
                        key={`${baseEditorId}:preview:${index}`}
                        data-annotation-preview-block={block.kind}
                        className={cn(
                            'min-w-0',
                            block.isInternallyClamped &&
                                (block.kind === 'text'
                                    ? FOLDED_TEXT_CLAMP_CLASS_NAME
                                    : FOLDED_SELECTOR_CLAMP_CLASS_NAME),
                        )}
                    >
                        {renderStaticContent(
                            `${baseEditorId}:preview:${index}`,
                            getSafeJsonContent(block.content),
                        )}
                    </div>
                ))}
            </div>
        ) : null
    return (
        <>
            <div
                ref={textBodyRef}
                data-testid="annotation-preview-body"
                data-annotation-preview-profile={
                    hasInlineReferences ? 'with-reference' : 'plain-text'
                }
                className="min-w-0"
            >
                <div
                    ref={setMeasureScopeElement}
                    data-annotation-editor-content="true"
                    className={cn(
                        'w-full min-w-0',
                        editable
                            ? EDITABLE_DOCUMENT_CLASS_NAME
                            : READ_ONLY_DOCUMENT_CLASS_NAME,
                        editable && 'select-text',
                    )}
                    style={
                        editable ? { WebkitTouchCallout: 'default' } : undefined
                    }
                >
                    {foldedPreviewBody ?? noteBody}
                </div>
            </div>
        </>
    )
}
export const renderAnnotationResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const annotationEntity = params.entity as AnnotationEntity
    const annotationContentReadinessKey =
        params.props.annotationContentReadinessKey ??
        getAnnotationResultContentReadinessKey({
            annotation: annotationEntity,
            referencesByContentEntityId: params.referencesByContentEntityId,
            query: params.query,
            viewMode: params.viewMode,
        })
    const annotationPreviewModel = getAnnotationPreviewModel({
        annotationContent: annotationEntity.content,
        contentEntitiesById: params.contentEntitiesById,
    })
    return {
        shrinkMode: 'annotation-preview',
        annotationPreviewShrinkMetadata: annotationPreviewModel
            ? {
                  isShrinkable:
                      annotationPreviewModel.shouldUseAnnotationShrinkOverlay,
              }
            : undefined,
        children: ({
            textBodyRef,
            isPreviewCollapsed,
            onContentReadyForShrinkMeasurement,
            onShrinkMeasurementPending,
        }) => (
            <AnnotationContent
                entity={annotationEntity}
                query={params.query}
                contentEntitiesById={params.contentEntitiesById}
                referencesByContentEntityId={params.referencesByContentEntityId}
                currentUserId={params.currentUserId}
                readOnlyEditorRuntime={params.readOnlyEditorRuntime}
                contentEntityResolver={params.contentEntityResolver}
                currentContentEntityId={params.currentContentEntityId}
                annotationHydrationState={params.annotationHydrationState}
                editable={params.props.isAnnotationEditing === true}
                composerFooter={params.props.footerOverride as React.ReactNode}
                editorId={params.props.annotationEditorId as string | undefined}
                editorRef={
                    params.props.annotationEditorRef as
                        | React.Ref<MemexEditorRef>
                        | undefined
                }
                onConfirm={
                    params.props.onAnnotationEditConfirm as
                        | ((options?: EditorConfirmEditOptions) => void)
                        | undefined
                }
                onCancel={
                    params.props.onAnnotationEditCancel as
                        | (() => void)
                        | undefined
                }
                onContentReadyForShrinkMeasurement={
                    onContentReadyForShrinkMeasurement
                }
                onShrinkMeasurementPending={onShrinkMeasurementPending}
                contentReadinessKey={annotationContentReadinessKey}
                onAnnotationContentReady={params.props.onAnnotationContentReady}
                textBodyRef={textBodyRef}
                isPreviewCollapsed={isPreviewCollapsed}
                previewModel={annotationPreviewModel}
            />
        ),
    }
}
