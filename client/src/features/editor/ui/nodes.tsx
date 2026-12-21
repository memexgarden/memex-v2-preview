import { referencePopoutEvents } from '../reference-popout-events'
import { Empty, EmptyTitle } from '@/features/core/ui/coss/empty'
import { useContext, useSyncExternalStore, type FC } from 'react'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { Button } from '@/features/core/ui/coss/button'
import { GlassButton } from '@/features/core/ui/project-registry/overlay-button/glass'
import { Badge } from '@/features/core/ui/coss/badge'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    hasTextSelectorMarkdownTable,
    TextSelectorMarkdownQuote,
} from './text-selector-markdown'
export { TextSelectorMarkdownQuote }
export type PdfTextMarkupType =
    | 'highlight'
    | 'underline'
    | 'strikeout'
    | 'squiggly'
import {
    timestampBadgeStyles,
    pill,
    NESTED_QUOTE_DOCUMENT_CLASS_NAME,
    flexCenter,
    primary,
} from './node-class-names'
import {
    NodeViewWrapper,
    type Content,
    type NodeViewProps,
} from '@tiptap/react'
import { Node, mergeAttributes } from '@tiptap/core'
import { ReactNodeViewRenderer } from '@tiptap/react'
import Icon from '@/features/core/ui/components/icon'
import { UserProfileIdentity } from '@/features/core/ui/components/user-profile-identity'
import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import {
    extractMemexReferenceIdsFromJSONContent,
    extractTextFromTiptapJSON,
} from '@app/common/features/annotations/types'
import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'

import {
    UniversalResultCard,
    useResolvedImageCandidateWithBgModules,
} from '@/ui-scripts/ui-capabilities'
import { OpenSearchResultSurfaceContext } from '@/features/search/ui/search-container/types'
import { getFaviconByUrl } from '@/utils/favicon'
import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'
import type {
    ContentEntity,
    ImageContentEntity,
    SelectorEntity,
    YoutubeContentEntity,
} from '@app/common/features/page-interactions/types'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import { isVideoTranscriptSelectorEntity } from '@app/common/features/page-interactions/types'
import { getPublicImageUrl } from '@/utils/image-url'
import {
    ExternalReferenceCountersContext,
    DepthContext,
    MemexEditorContext,
    MemexReferenceEmbedModeContext,
} from './contexts'
import {
    resolveReferencePillEntity,
    useMemexContentEntityResolver,
    useMemexEditorRuntime,
    useReferencePillContentEntities,
} from './reference-pill-entities'
import {
    buildYoutubeVideoUrl,
    getYoutubeScreenshotRecoveryState,
    waitForVideoFrameAtTime,
} from '../youtube-screenshot-recovery'
import { getCanonicalContentEntityId } from '@/ui-scripts/content-entity-cache'
import {
    buildInlineYoutubeEmbedUrl,
    createReferenceMediaNavigation,
    createReferenceNavigation,
    emitScrollToReference,
    getCanonicalImageId,
    getSelectorTargetEntity,
    resolveContentEntityByAnyId,
} from './reference-navigation'
export {
    getAnnotationScrollTargetId,
    seekTranscriptReferenceOnCurrentPage,
} from './reference-navigation'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { EverythingMemexPillLogic } from './everything-memex-pill-logic'
import {
    ImageReferencePillLogic,
    ReferenceHoverLogic,
    ReferencePopoutLogic,
    TextSelectorPillLogic,
} from './nodes-logic'
import { YoutubeReferencePillLogic } from './youtube-reference-pill-logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { MemexReferenceChip } from './reference-chip'
import type {
    ReferenceNodeViewEditor,
    ReferenceNodeViewProps,
} from '../reference-node-view'
import {
    EyeIcon,
    HashIcon,
    MessageSquareIcon,
    PencilIcon,
    XIcon,
} from '@/features/icons'

interface MentionPillProps extends ReferenceNodeViewProps {
    // oxlint-disable-next-line typescript/no-explicit-any
    resolvedData?: any
    isLoading?: boolean
    isError?: boolean
    resolvedType?: string | null
}
// Tiptap gives a node view one getPos function for its whole life. The
// document is an argument so that a cached call is redone for each new
// document, the only time this node's position can change.
function getNodePositionInDocument(
    _doc: ReferenceNodeViewEditor['state']['doc'],
    getPos: ReferenceNodeViewProps['getPos'],
): number | undefined {
    return getPos()
}
const YOUTUBE_TIMESTAMP_REFERENCE_TYPES = new Set([
    'video_transcript',
    'transcript-segment',
    'youtube-segment',
    'youtube-range-selector',
])
function getPdfTextMarkupType(
    selector: SelectorEntity | null,
): PdfTextMarkupType | null {
    if (selector?.selector_type !== 'text_selector') {
        return null
    }
    const position = selector.position
    const pdfMarkupType =
        position != null &&
        typeof position === 'object' &&
        !Array.isArray(position) &&
        'pdfMarkupType' in position
            ? position.pdfMarkupType
            : null
    if (
        pdfMarkupType === 'highlight' ||
        pdfMarkupType === 'underline' ||
        pdfMarkupType === 'strikeout' ||
        pdfMarkupType === 'squiggly'
    ) {
        return pdfMarkupType
    }
    return null
}
function getContentEntityIdentityIds(
    entity: ContentEntity | null | undefined,
    fallbackId?: string | null,
): Set<string> {
    return new Set(
        [
            fallbackId,
            entity?.id,
            getCanonicalContentEntityId(entity),
            (
                entity as
                    | {
                          content_id?: unknown
                      }
                    | null
                    | undefined
            )?.content_id,
        ].filter(
            (id): id is string =>
                typeof id === 'string' && id.trim().length > 0,
        ),
    )
}
function doIdentitySetsOverlap(left: Set<string>, right: Set<string>): boolean {
    for (const id of left) {
        if (right.has(id)) {
            return true
        }
    }
    return false
}
function getSelectorTargetIdentityIds(params: {
    contentEntities: Record<string, ContentEntity>
    selector: SelectorEntity
}): Set<string> {
    const targetEntity = getSelectorTargetEntity(params)
    return getContentEntityIdentityIds(targetEntity, params.selector.target_id)
}
function getSelectorTargetIdentityKey(params: {
    contentEntities: Record<string, ContentEntity>
    selector: SelectorEntity
}): string | null {
    const targetEntity = getSelectorTargetEntity(params)
    return (
        getCanonicalContentEntityId(targetEntity) ??
        targetEntity?.id ??
        params.selector.target_id ??
        null
    )
}
function getReferencedSelectorTargetIdentityKeys(params: {
    annotationContent?: unknown
    contentEntities: Record<string, ContentEntity>
}): Set<string> {
    const targetKeys = new Set<string>()
    for (const referenceId of extractMemexReferenceIdsFromJSONContent(
        params.annotationContent,
    )) {
        const referencedEntity = resolveContentEntityByAnyId<SelectorEntity>(
            params.contentEntities,
            referenceId,
        )
        if (referencedEntity?.type !== 'selector') {
            continue
        }
        const targetKey = getSelectorTargetIdentityKey({
            contentEntities: params.contentEntities,
            selector: referencedEntity,
        })
        if (targetKey) {
            targetKeys.add(targetKey)
        }
    }
    return targetKeys
}
function isReferenceToCurrentContentEntity(params: {
    contentEntities: Record<string, ContentEntity>
    currentContentEntityId?: ContentEntity['id'] | null
    referenceContentId?: ContentEntity['id'] | null
}): boolean {
    const referenceContentId = params.referenceContentId?.trim()
    const currentContentEntityId = params.currentContentEntityId?.trim()
    if (!referenceContentId || !currentContentEntityId) {
        return false
    }
    const currentEntity = resolveContentEntityByAnyId(
        params.contentEntities,
        currentContentEntityId,
    )
    const referencedEntity = resolveContentEntityByAnyId(
        params.contentEntities,
        referenceContentId,
    )
    const currentIds = new Set(
        [
            currentContentEntityId,
            getCanonicalContentEntityId(currentEntity),
        ].filter((id): id is string => Boolean(id)),
    )
    const referencedIds = [
        referenceContentId,
        getCanonicalContentEntityId(referencedEntity),
    ].filter((id): id is string => Boolean(id))
    return referencedIds.some((id) => currentIds.has(id))
}
export function shouldHideCurrentContentReferenceBlock(params: {
    isBlock: boolean
    contentEntities: Record<string, ContentEntity>
    currentContentEntityId?: ContentEntity['id'] | null
    referenceContentId?: ContentEntity['id'] | null
}): boolean {
    return (
        params.isBlock &&
        isReferenceToCurrentContentEntity({
            contentEntities: params.contentEntities,
            currentContentEntityId: params.currentContentEntityId,
            referenceContentId: params.referenceContentId,
        })
    )
}
export function shouldShowTextSelectorReferenceTitle(params: {
    contentEntities: Record<string, ContentEntity>
    currentContentEntityId?: ContentEntity['id'] | null
    selectorContentId?: ContentEntity['id'] | null
    annotationContent?: unknown
}): boolean {
    const selectorContentId = params.selectorContentId?.trim()
    const currentContentEntityId = params.currentContentEntityId?.trim()
    if (!selectorContentId || !currentContentEntityId) {
        return true
    }
    const selector = resolveContentEntityByAnyId<SelectorEntity>(
        params.contentEntities,
        selectorContentId,
    )
    if (selector?.type !== 'selector') {
        return true
    }
    const currentContentEntity = resolveContentEntityByAnyId(
        params.contentEntities,
        currentContentEntityId,
    )
    const selectorTargetIds = getSelectorTargetIdentityIds({
        contentEntities: params.contentEntities,
        selector,
    })
    const currentContentIds = getContentEntityIdentityIds(
        currentContentEntity,
        currentContentEntityId,
    )
    const selectorTargetsCurrentContent = doIdentitySetsOverlap(
        selectorTargetIds,
        currentContentIds,
    )
    const selectorTargetCount = getReferencedSelectorTargetIdentityKeys({
        annotationContent: params.annotationContent,
        contentEntities: params.contentEntities,
    }).size
    return !selectorTargetsCurrentContent || selectorTargetCount > 1
}
const isTiptapJsonContent = (value: unknown): value is JSONContent =>
    value != null && typeof value === 'object' && !Array.isArray(value)
const isEmptyParagraphContent = (node: JSONContent): boolean =>
    node.type === 'paragraph' &&
    (!Array.isArray(node.content) || node.content.length === 0)
export function stripTrailingEmptyParagraphsFromSelectorContent(
    content: Content,
): Content {
    if (typeof content === 'string') {
        return content
    }
    if (Array.isArray(content)) {
        let endIndex = content.length
        while (
            endIndex > 0 &&
            isTiptapJsonContent(content[endIndex - 1]) &&
            isEmptyParagraphContent(content[endIndex - 1])
        ) {
            endIndex -= 1
        }
        return endIndex === content.length
            ? content
            : content.slice(0, endIndex)
    }
    if (!isTiptapJsonContent(content) || !Array.isArray(content.content)) {
        return content
    }
    let endIndex = content.content.length
    while (
        endIndex > 0 &&
        isEmptyParagraphContent(content.content[endIndex - 1])
    ) {
        endIndex -= 1
    }
    if (endIndex === content.content.length) {
        return content
    }
    return {
        ...content,
        content: content.content.slice(0, endIndex),
    }
}
// A highlight stored only as text, as a document, so it renders like the
// highlights that carry their own content.
const getTextSelectorHighlightContent = (highlight: string): JSONContent => ({
    type: 'doc',
    content: highlight
        .split(/\n{2,}/)
        .map((paragraph) => paragraph.trim())
        .filter((paragraph) => paragraph.length > 0)
        .map((paragraph) => ({
            type: 'paragraph',
            content: paragraph
                .split('\n')
                .flatMap((line, index) => [
                    ...(index > 0 ? [{ type: 'hardBreak' }] : []),
                    ...(line.length > 0 ? [{ type: 'text', text: line }] : []),
                ]),
        })),
})
const resolveYoutubeVideoId = (
    ...candidates: Array<string | null | undefined>
): string | undefined => {
    for (const candidate of candidates) {
        if (!candidate) {
            continue
        }
        const fromUrl = extractYoutubeIdFromUrl(candidate)
        const normalized = fromUrl ?? candidate
        if (/^[A-Za-z0-9_-]{11}$/.test(normalized)) {
            return normalized
        }
    }
    return undefined
}
export const getYoutubeSegmentReferenceLabel = (params: {
    contentEntities: Record<string, ContentEntity>
    selectorId?: string | null
    contentId?: string | null
}): string | null => {
    const selectorEntity = resolveContentEntityByAnyId<SelectorEntity>(
        params.contentEntities,
        params.selectorId ?? params.contentId ?? undefined,
    )
    if (
        selectorEntity?.type !== 'selector' ||
        !isVideoTranscriptSelectorEntity(selectorEntity)
    ) {
        return null
    }
    const startTime = Number(selectorEntity.start_time)
    if (!Number.isFinite(startTime)) {
        return null
    }
    return formatSecondsToHHMMSS(startTime)
}

////////////////////////////////////////////////////
// MENTION BLOCK TYPES
////////////////////////////////////////////////////

const commonAttrs = {
    contentId: {
        default: null,
    },
    selectorId: {
        default: null,
    },
    tagId: {
        default: null,
    },
    highlight: {
        default: null,
    },
    comment: {
        default: null,
    },
    title: {
        default: null,
    },
    url: {
        default: null,
    },
    favicon: {
        default: null,
    },
    startTime: {
        default: null,
    },
    youtubeId: {
        default: null,
    },
    content: {
        default: null,
    },
    endTime: {
        default: null,
    },
    speakerId: {
        default: null,
    },
    imageUrl: {
        default: null,
    },
    imageId: {
        default: null,
    },
    chatMessageId: {
        default: null,
    },
    chatMessageNumber: {
        default: null,
    },
    searchChunkContext: {
        default: null,
    },
    renderType: {
        default: null,
    },
    referenceType: {
        default: null,
    },
    color: {
        default: null,
    },
    isLoading: {
        default: false,
    },
    isError: {
        default: false,
    },
}
const userAttrs = {
    userId: {
        default: null,
    },
    fallbackName: {
        default: null,
    },
    avatarSrc: {
        default: null,
    },
}
function getSafeInlineUserAvatarSrc(
    profile: PublicUserProfile | undefined,
    attrAvatarSrc: unknown,
): string | undefined {
    const avatarSrc =
        typeof attrAvatarSrc === 'string'
            ? attrAvatarSrc
            : typeof (
                    profile as unknown as
                        | {
                              avatarSrc?: unknown
                          }
                        | undefined
                )?.avatarSrc === 'string'
              ? (
                    profile as unknown as {
                        avatarSrc: string
                    }
                ).avatarSrc
              : typeof (
                      profile as unknown as
                          | {
                                avatarUrl?: unknown
                            }
                          | undefined
                  )?.avatarUrl === 'string'
                ? (
                      profile as unknown as {
                          avatarUrl: string
                      }
                  ).avatarUrl
                : undefined
    return avatarSrc?.startsWith('data:') || avatarSrc?.startsWith('blob:')
        ? avatarSrc
        : undefined
}
export const InlineUserLabel: FC<Pick<NodeViewProps, 'node'>> = ({ node }) => {
    const runtime = useMemexEditorRuntime()
    const userId =
        typeof node.attrs.userId === 'string' ? node.attrs.userId.trim() : ''
    const fallbackName =
        typeof node.attrs.fallbackName === 'string'
            ? node.attrs.fallbackName
            : null
    const globalState = useLogicState(runtime.globalLogic)
    const publicUserProfilesById = globalState.publicUserProfilesById ?? {}
    const profile = publicUserProfilesById[userId]
    if (!userId) {
        return null
    }
    return (
        <NodeViewWrapper
            as="span"
            data-user-id={userId}
            style={{
                display: 'inline-flex',
                verticalAlign: 'middle',
            }}
        >
            <UserProfileIdentity
                userId={userId}
                cache={publicUserProfilesById}
                fallbackName={fallbackName}
                avatarSrc={getSafeInlineUserAvatarSrc(
                    profile,
                    node.attrs.avatarSrc,
                )}
                useDefaultAvatarSrc={false}
            />
        </NodeViewWrapper>
    )
}
const createParseHTML = (tag: string) => {
    return [
        {
            tag,
            getAttrs: (node: unknown) => {
                if (typeof node === 'string') return false
                const element = node as HTMLElement
                return {
                    contentId: element.getAttribute('data-content-id') || null,
                    tagId: element.getAttribute('data-tag-id') || null,
                    chatMessageId:
                        element.getAttribute('data-chat-message-id') || null,
                    chatMessageNumber: (() => {
                        const value = element.getAttribute(
                            'data-chat-message-number',
                        )
                        if (value == null || value.trim().length === 0) {
                            return null
                        }
                        const parsed = Number(value)
                        return Number.isFinite(parsed) ? parsed : null
                    })(),
                    searchChunkContext:
                        element.getAttribute('data-search-chunk-context') ||
                        null,
                    startTime: (() => {
                        const attribute =
                            element.getAttribute('data-start-time')
                        if (attribute == null) {
                            return null
                        }
                        const value = Number(attribute)
                        return Number.isFinite(value) && value >= 0
                            ? value
                            : null
                    })(),
                    endTime: (() => {
                        const attribute = element.getAttribute('data-end-time')
                        if (attribute == null) {
                            return null
                        }
                        const value = Number(attribute)
                        return Number.isFinite(value) && value >= 0
                            ? value
                            : null
                    })(),
                    speakerId: element.getAttribute('data-speaker-id') || null,
                    id: element.getAttribute('data-id') || null,
                }
            },
        },
    ]
}
const createRenderHTML = (
    tag: 'span' | 'div',
    dataType: string,
    className: string,
    style?: string,
) => {
    return ({
        HTMLAttributes,
        node,
    }: {
        HTMLAttributes: Record<string, unknown>
        node: {
            attrs: Record<string, unknown>
        }
    }): [string, Record<string, unknown>] => {
        const attrs: Record<string, string | null> = {
            'data-type': dataType,
            class: className,
        }
        if (style) {
            attrs.style = style
        }
        if (node.attrs.contentId)
            attrs['data-content-id'] = String(node.attrs.contentId)
        if (node.attrs.tagId) attrs['data-tag-id'] = String(node.attrs.tagId)
        if (node.attrs.chatMessageId) {
            attrs['data-chat-message-id'] = String(node.attrs.chatMessageId)
        }
        if (node.attrs.chatMessageNumber != null) {
            attrs['data-chat-message-number'] = String(
                node.attrs.chatMessageNumber,
            )
        }
        if (node.attrs.searchChunkContext) {
            attrs['data-search-chunk-context'] = String(
                node.attrs.searchChunkContext,
            )
        }
        if (node.attrs.startTime != null) {
            attrs['data-start-time'] = String(node.attrs.startTime)
        }
        if (node.attrs.endTime != null) {
            attrs['data-end-time'] = String(node.attrs.endTime)
        }
        if (node.attrs.speakerId) {
            attrs['data-speaker-id'] = String(node.attrs.speakerId)
        }
        if (node.attrs.id) attrs['data-id'] = String(node.attrs.id)
        return [tag, mergeAttributes(HTMLAttributes, attrs)] as [
            string,
            Record<string, unknown>,
        ]
    }
}
const createMentionDispatcher = (isBlock: boolean) => {
    const MentionDispatcher: FC<ReferenceNodeViewProps> = (props) => {
        const currentDepth = useContext(DepthContext)
        const editorContext = useContext(MemexEditorContext)
        const runtime = useMemexEditorRuntime()
        const globalState = useLogicState(runtime.globalLogic)
        const type = props.node.attrs.referenceType as string
        const renderType = props.node.attrs.renderType as 'big' | 'small'
        const resolvedData = props.node.attrs
        const isLoading = Boolean(props.node.attrs.isLoading)
        const isError = Boolean(props.node.attrs.isError)
        const contentId =
            typeof props.node.attrs.contentId === 'string'
                ? props.node.attrs.contentId
                : undefined
        const externalReferenceCounters = useContext(
            ExternalReferenceCountersContext,
        )
        const checksCurrentContent =
            isBlock &&
            editorContext.editorContext === 'notes' &&
            !YOUTUBE_TIMESTAMP_REFERENCE_TYPES.has(type)
        const currentContentEntityId =
            editorContext.currentContentEntityId ??
            (checksCurrentContent &&
            typeof globalState.currentContentEntity === 'string'
                ? globalState.currentContentEntity
                : undefined)
        const contentEntities = useReferencePillContentEntities(
            checksCurrentContent ? [contentId, currentContentEntityId] : [],
        )
        if (
            checksCurrentContent &&
            shouldHideCurrentContentReferenceBlock({
                isBlock,
                contentEntities,
                currentContentEntityId,
                referenceContentId: contentId,
            })
        ) {
            return (
                <NodeViewWrapper
                    data-hidden-current-content-reference="true"
                    className="hidden"
                    style={{
                        display: 'none',
                    }}
                />
            )
        }
        if (!isBlock || editorContext.editorContext === 'agent-chat') {
            return (
                <NodeViewWrapper
                    as={isBlock ? 'div' : 'span'}
                    className={isBlock ? 'min-w-0' : 'inline'}
                >
                    <MemexReferenceChip
                        contentId={contentId ?? ''}
                        attrs={props.node.attrs}
                        {...(contentId != null &&
                        externalReferenceCounters?.[contentId] != null
                            ? { counter: externalReferenceCounters[contentId] }
                            : {})}
                    />
                </NodeViewWrapper>
            )
        }
        if (isBlock && currentDepth >= 1 && type === 'annotation') {
            return (
                <NodeViewWrapper>
                    {isLoading ? (
                        <div
                            data-reference-loading={'true'}
                            className={
                                'inline-flex items-center gap-1 cursor-default min-w-5 min-h-4 bg-muted'
                            }
                        />
                    ) : (
                        <div
                            data-reference-loading={undefined}
                            className={
                                'inline-flex items-center gap-1 cursor-default bg-muted'
                            }
                        >
                            <>
                                <span className={'text-sm'}>{'🔗'}</span>
                            </>
                        </div>
                    )}
                </NodeViewWrapper>
            )
        }
        const childProps: MentionPillProps = {
            ...props,
            resolvedData,
            isLoading,
            isError,
            resolvedType: type,
        }
        const pillContent = (() => {
            if (props.node.attrs.contentId === 'everythingMemex') {
                return <EverythingMemexPill {...childProps} mode={renderType} />
            }
            switch (type) {
                case 'video_transcript':
                case 'transcript-segment':
                case 'youtube-segment':
                case 'youtube-screenshot':
                case 'youtube-range-selector':
                    return <YoutubePill {...childProps} mode={renderType} />
                case 'image':
                    return <ImagePill {...childProps} mode={renderType} />
                case 'drawing':
                    return <DrawingPill {...childProps} />
                case 'page-segment':
                case 'text-selector':
                    return (
                        <TextSelectorPill {...childProps} mode={renderType} />
                    )
                case 'annotation':
                    return <AnnotationsPill {...childProps} mode={renderType} />
                case 'page':
                case 'web':
                case 'twitter':
                case 'youtube':
                case 'youtubeShorts':
                case 'chat-message':
                    return (
                        <ContentReferencePill
                            {...childProps}
                            mode={renderType}
                        />
                    )
                case 'tag':
                    return <TagPill {...childProps} mode={renderType} />
                case 'view':
                    return (
                        <ViewReferencePill {...childProps} mode={renderType} />
                    )
                default:
                    return (
                        <ContentReferencePill
                            {...childProps}
                            mode={renderType}
                        />
                    )
            }
        })()
        return pillContent
    }
    return MentionDispatcher
}
export const InlineMentionDispatcher = createMentionDispatcher(false)
export const BlockMentionDispatcher = createMentionDispatcher(true)
export const InlineMention = Node.create({
    name: 'memex-inline-reference',
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,
    draggable: false,
    addAttributes() {
        return commonAttrs
    },
    parseHTML() {
        return [
            ...createParseHTML('span[data-type="memex-reference"]'),
            ...createParseHTML('span[data-type="memex-inline-reference"]'),
        ]
    },
    renderHTML: createRenderHTML('span', 'memex-reference', 'memex-reference'),
    addNodeView() {
        return ReactNodeViewRenderer(InlineMentionDispatcher)
    },
})
export const InlineUser = Node.create({
    name: 'memex-inline-user',
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,
    draggable: false,
    addAttributes() {
        return userAttrs
    },
    parseHTML() {
        return [
            {
                tag: 'span[data-type="memex-inline-user"]',
                getAttrs: (node: unknown) => {
                    if (typeof node === 'string') return false
                    const element = node as HTMLElement
                    return {
                        userId: element.getAttribute('data-user-id') || null,
                        fallbackName:
                            element.getAttribute('data-fallback-name') || null,
                        avatarSrc:
                            element.getAttribute('data-avatar-src') || null,
                    }
                },
            },
        ]
    },
    renderHTML({ HTMLAttributes, node }) {
        return [
            'span',
            mergeAttributes(HTMLAttributes, {
                'data-type': 'memex-inline-user',
                'data-user-id': node.attrs.userId,
                'data-fallback-name': node.attrs.fallbackName,
                'data-avatar-src': node.attrs.avatarSrc,
            }),
        ]
    },
    addNodeView() {
        return ReactNodeViewRenderer(InlineUserLabel)
    },
})
export const BlockMention = Node.create({
    name: 'memex-block-reference',
    group: 'block',
    inline: false,
    content: '',
    atom: true,
    defining: true,
    isolating: true,
    selectable: false,
    draggable: true,
    addAttributes() {
        return commonAttrs
    },
    parseHTML() {
        return [
            ...createParseHTML('div[data-type="memex-reference"]'),
            ...createParseHTML('div[data-type="memex-block-reference"]'),
        ]
    },
    renderHTML: createRenderHTML(
        'div',
        'memex-reference',
        'memex-reference full-width-block',
        'display: flex',
    ),
    addNodeView() {
        return ReactNodeViewRenderer(BlockMentionDispatcher)
    },
})
const EverythingMemexPill: FC<
    MentionPillProps & {
        mode: 'big' | 'small'
    }
> = ({ node, editor, deleteNode, resolvedData, mode }) => {
    const { browserDeviceInfo } = useMemexEditorRuntime().uiCapabilities.editor
    const tooltipDeviceInfo = useSyncExternalStore(
        browserDeviceInfo.subscribe,
        browserDeviceInfo.getSnapshot,
        browserDeviceInfo.getServerSnapshot,
    )

    const { title, contentId } = {
        ...node.attrs,
        ...resolvedData,
    }
    const logicInputs1 = {
        editor,
        deleteNode,
    }
    const { logic, state } = useLogic({
        LogicClass: EverythingMemexPillLogic,
        deps: {},
        inputs: logicInputs1,
    })
    const { iconRef } = logic
    const isEditable = editor.isEditable

    return (
        <NodeViewWrapper
            className="memex-reference"
            type="everything-memex"
            data-content-id={contentId}
        >
            <LazyTooltip
                delay={0}
                closeDelay={0}
                render={
                    <Badge
                        render={<div />}
                        ref={iconRef}
                        onMouseEnter={logic.handleMouseEnter}
                        onMouseLeave={logic.handleMouseLeave}
                        className={
                            'inline-flex items-center gap-0.5 cursor-default select-none align-middle mx-0.5 mt-0 mb-2'
                        }
                    >
                        <>
                            {state.hovered && isEditable ? (
                                <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    onClick={logic.handleRemove}
                                    aria-label="Remove mention"
                                >
                                    <XIcon size="18px" className="shrink-0" />
                                </Button>
                            ) : (
                                <Icon
                                    originalImage
                                    icon={'memexLogo'}
                                    size="18px"
                                />
                            )}
                            <span>{title}</span>
                        </>
                    </Badge>
                }
                disabled={!tooltipDeviceInfo.shouldUseHoverInteractions}
                disableHoverablePopup
                side={'bottom'}
                content={
                    <span>
                        Based on the rest of your prompt,
                        <br />
                        we include your most relevant saves.
                    </span>
                }
            />
        </NodeViewWrapper>
    )
}
export const YoutubePill: FC<
    MentionPillProps & {
        mode: 'big' | 'small'
    }
> = ({
    node,
    editor,
    deleteNode,
    getPos,
    resolvedData,
    isLoading,
    isError,
    mode,
}) => {
    const {
        title,
        startTime,
        endTime,
        favicon,
        contentId,
        imageUrl,
        speakerId,
        youtubeId: runtimeYoutubeId,
        url,
        imageId,
    } = {
        ...node.attrs,
        ...resolvedData,
    }
    const referenceEmbedMode = useContext(MemexReferenceEmbedModeContext)
    const { services, globalLogic, bgModules } = useMemexEditorRuntime()
    const globalState = useLogicState(globalLogic)
    const globalUserId = globalState.user?.id
    const globalCurrentContentEntity = globalState.currentContentEntity
    const contentEntityResolver = useMemexContentEntityResolver()
    const { editorContext, currentContentEntityId, onReferenceActivate } =
        useContext(MemexEditorContext)
    const { assetUserId } = useContext(MemexEditorContext)
    const userId = assetUserId ?? globalUserId
    const imageLookupId = imageId || contentId
    const contentEntities = useReferencePillContentEntities([
        imageLookupId,
        contentId,
        currentContentEntityId ?? globalCurrentContentEntity,
    ])
    const cachedEntity = resolveContentEntityByAnyId<ImageContentEntity>(
        contentEntities,
        imageLookupId,
    )
    const resolvedImageId = getCanonicalImageId(cachedEntity, imageLookupId)
    const primaryUrl =
        imageUrl ||
        (userId && resolvedImageId
            ? getPublicImageUrl(
                  {
                      userId,
                      imageId: resolvedImageId,
                  },
                  services.runtimeConfig,
              )
            : null)
    const cachedDataUrl = cachedEntity?.original_url?.startsWith('data:')
        ? cachedEntity.original_url
        : cachedEntity?.source_url?.startsWith('data:')
          ? cachedEntity.source_url
          : null
    const currentContentId = globalCurrentContentEntity
    const contentEntity = resolveContentEntityByAnyId<SelectorEntity>(
        contentEntities,
        contentId,
    )
    const targetEntity =
        contentEntity?.target_entity ??
        resolveContentEntityByAnyId<ContentEntity>(
            contentEntities,
            contentEntity?.target_id,
        )
    const youtubeId = resolveYoutubeVideoId(
        runtimeYoutubeId,
        url,
        contentEntity?.url,
        contentEntity?.external_id,
        (targetEntity as YoutubeContentEntity | undefined)?.url,
        (targetEntity as YoutubeContentEntity | undefined)?.external_id,
        (targetEntity as YoutubeContentEntity | undefined)?.id,
    )
    const firstReferencedTime = Number(startTime)
    const currentNodePosition = getNodePositionInDocument(
        editor.state.doc,
        getPos,
    )
    const referenceTargetIdentityKey =
        contentEntity?.type === 'selector'
            ? getSelectorTargetIdentityKey({
                  contentEntities,
                  selector: contentEntity,
              })
            : youtubeId
              ? `youtube:${youtubeId}`
              : null
    let firstYoutubeTimestampReferencePosition: number | null = null
    const firstYoutubeReferencePositionByTarget = new Map<string, number>()
    const youtubeReferenceTargetIdentityKeys = new Set<string>()
    editor.state.doc.descendants((candidateNode, position) => {
        if (
            !['memex-block-reference', 'memex-inline-reference'].includes(
                candidateNode.type.name,
            ) ||
            candidateNode.attrs.referenceType === 'youtube-screenshot' ||
            !YOUTUBE_TIMESTAMP_REFERENCE_TYPES.has(
                candidateNode.attrs.referenceType,
            )
        ) {
            return true
        }
        if (firstYoutubeTimestampReferencePosition == null) {
            firstYoutubeTimestampReferencePosition = position
        }
        const candidateContentId =
            typeof candidateNode.attrs.contentId === 'string'
                ? candidateNode.attrs.contentId
                : undefined
        const candidateEntity = resolveContentEntityByAnyId<SelectorEntity>(
            contentEntities,
            candidateContentId,
        )
        const candidateTargetIdentityKey =
            candidateEntity?.type === 'selector'
                ? getSelectorTargetIdentityKey({
                      contentEntities,
                      selector: candidateEntity,
                  })
                : typeof candidateNode.attrs.youtubeId === 'string'
                  ? `youtube:${candidateNode.attrs.youtubeId}`
                  : typeof candidateNode.attrs.url === 'string'
                    ? `youtube-url:${candidateNode.attrs.url}`
                    : candidateContentId
                      ? `content:${candidateContentId}`
                      : null
        if (candidateTargetIdentityKey) {
            youtubeReferenceTargetIdentityKeys.add(candidateTargetIdentityKey)
            if (
                !firstYoutubeReferencePositionByTarget.has(
                    candidateTargetIdentityKey,
                )
            ) {
                firstYoutubeReferencePositionByTarget.set(
                    candidateTargetIdentityKey,
                    position,
                )
            }
        }
        return false
    })
    const isFirstYoutubeTimestampReference =
        firstYoutubeTimestampReferencePosition == null ||
        currentNodePosition == null ||
        currentNodePosition === firstYoutubeTimestampReferencePosition
    const isFirstYoutubeReferenceForTarget =
        referenceTargetIdentityKey == null ||
        currentNodePosition == null ||
        currentNodePosition ===
            firstYoutubeReferencePositionByTarget.get(
                referenceTargetIdentityKey,
            )
    const resolvedCurrentContentEntityId =
        currentContentEntityId ?? globalCurrentContentEntity
    const currentContentEntity = resolvedCurrentContentEntityId
        ? resolveContentEntityByAnyId(
              contentEntities,
              resolvedCurrentContentEntityId,
          )
        : null
    const referenceTargetsCurrentContent =
        contentEntity?.type === 'selector' &&
        doIdentitySetsOverlap(
            getSelectorTargetIdentityIds({
                contentEntities,
                selector: contentEntity,
            }),
            getContentEntityIdentityIds(
                currentContentEntity,
                resolvedCurrentContentEntityId,
            ),
        )
    const referencesMultipleYoutubeVideos =
        youtubeReferenceTargetIdentityKeys.size > 1
    const shouldRenderCurrentPageTimestampOnly =
        mode === 'big' &&
        resolvedData.referenceType !== 'youtube-screenshot' &&
        referenceTargetsCurrentContent &&
        !referencesMultipleYoutubeVideos
    const usesInlineYoutubeEmbedPresentation =
        mode === 'big' &&
        referenceEmbedMode === 'inline-youtube' &&
        resolvedData.referenceType !== 'youtube-screenshot' &&
        youtubeId != null &&
        startTime !== null &&
        startTime !== undefined &&
        Number.isFinite(firstReferencedTime)
    const shouldRenderInlineYoutubeEmbed =
        usesInlineYoutubeEmbedPresentation &&
        isFirstYoutubeTimestampReference &&
        !referenceTargetsCurrentContent
    const shouldRenderInlineYoutubeTimestampOnly =
        (shouldRenderCurrentPageTimestampOnly ||
            (usesInlineYoutubeEmbedPresentation &&
                !isFirstYoutubeReferenceForTarget)) &&
        !isError
    const recoveryState = getYoutubeScreenshotRecoveryState({
        referenceType: resolvedData.referenceType,
        youtubeId,
        currentPageUrl: window.location.href,
    })
    const { logic: youtubeLogic } = useLogic({
        LogicClass: YoutubeReferencePillLogic,
        deps: {},
        inputs: {
            editor,
            nodeAttrs: node.attrs,
            resolvedData,
            contentId,
            imageLookupId,
            youtubeId,
            startTime,
            endTime,
            contentEntity,
            targetEntity,
            currentContentId,
            usesInlineYoutubeEmbedPresentation,
            canRetryScreenshotOnCurrentPage:
                recoveryState.canRetryOnCurrentPage,
            editorContext,
            onReferenceActivate,
            contentEntityResolver,
            navigation: createReferenceMediaNavigation(globalLogic),
            services,
            bgModules,
        },
    })
    const { image: imageLogic } = youtubeLogic.plugins
    const imageState = useLogicState(imageLogic)
    const {
        hovered,
        imageSrc,
        isImageLoading,
        imageLoadFailed,
        retryScreenshotState,
    } = imageState
    const { setHovered, inlineYoutubeIframeRef } = imageLogic
    useResolvedImageCandidateWithBgModules(
        cachedDataUrl ? undefined : (primaryUrl ?? undefined),
        bgModules,
        {
            enabled:
                mode !== 'small' &&
                resolvedData.referenceType === 'youtube-screenshot',
            onChange: ({ resolvedSrc, status }) =>
                imageLogic.handleResolvedImageChange({
                    sourceUrl: primaryUrl,
                    cachedDataUrl,
                    status,
                    resolvedSrc,
                    missingSourceIsError: true,
                }),
        },
    )
    if (mode === 'small') {
        return (
            <NodeViewWrapper
                className="memex-reference"
                type="youtube-range-selector"
                data-content-id={contentId}
            >
                {
                    <span
                        className={`${pill} memex-reference-pill--small-text-selector ${timestampBadgeStyles} inline-flex min-w-fit gap-1.5 mx-0.5 ${primary}`}
                    >
                        <>
                            {
                                <Button
                                    data-reference-primary-action={true}
                                    onClick={(event) =>
                                        youtubeLogic.seekToTime(
                                            event,
                                            startTime,
                                        )
                                    }
                                    variant={'ghost'}
                                    size="icon-xs"
                                    aria-label={'Open YouTube reference'}
                                />
                            }

                            {startTime !== null && startTime !== undefined && (
                                <>
                                    {speakerId != null &&
                                        String(speakerId).trim() && (
                                            <Badge
                                                className={
                                                    'inline-flex items-center justify-center w-3.5 h-4 min-w-3.5 box-border whitespace-nowrap'
                                                }
                                            >
                                                <>{String(speakerId).trim()}</>
                                            </Badge>
                                        )}
                                    <span>
                                        {formatSecondsToHHMMSS(
                                            Number(startTime),
                                        )}
                                    </span>
                                    {endTime !== null &&
                                        endTime !== undefined && (
                                            <>
                                                {' - '}
                                                <span>
                                                    {formatSecondsToHHMMSS(
                                                        Number(endTime),
                                                    )}
                                                </span>
                                            </>
                                        )}
                                </>
                            )}
                        </>
                    </span>
                }
            </NodeViewWrapper>
        )
    }
    if (isLoading) {
        return (
            <NodeViewWrapper
                className="memex-reference"
                type="youtube-range-selector"
                data-content-id={contentId}
            >
                {
                    <div
                        data-reference-loading={'true'}
                        className={cn(
                            'group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted',
                            cn(
                                `memex-reference-pill--big-youtube w-full py-0.5 px-3 gap-1 justify-between bg-muted min-h-8 ${primary}`,
                                undefined,
                            ),
                        )}
                    />
                }
            </NodeViewWrapper>
        )
    }
    if (shouldRenderInlineYoutubeTimestampOnly) {
        return (
            <NodeViewWrapper
                className="memex-reference"
                type="youtube-range-selector"
                data-content-id={contentId}
                style={{
                    display: 'inline-flex',
                    width: 'auto',
                }}
            >
                {
                    <span className="mr-1 inline-flex items-center">
                        <>
                            {
                                <Button
                                    type={'button'}
                                    onClick={(event) =>
                                        youtubeLogic.seekToTime(
                                            event,
                                            startTime,
                                        )
                                    }
                                    aria-label={`Jump to start time ${formatSecondsToHHMMSS(Number(startTime))}`}
                                    className={
                                        'h-auto inline-flex items-center min-h-6 whitespace-nowrap'
                                    }
                                    variant={'ghost'}
                                    size={'sm'}
                                >
                                    {formatSecondsToHHMMSS(Number(startTime))}
                                </Button>
                            }
                            {endTime !== null && endTime !== undefined && (
                                <>
                                    {
                                        <span
                                            className={cn(
                                                'text-sm',
                                                'text-muted-foreground',
                                                'select-none',
                                            )}
                                        >
                                            <>–</>
                                        </span>
                                    }
                                    {
                                        <Button
                                            type={'button'}
                                            onClick={(event) =>
                                                youtubeLogic.seekToTime(
                                                    event,
                                                    endTime,
                                                )
                                            }
                                            aria-label={`Jump to end time ${formatSecondsToHHMMSS(Number(endTime))}`}
                                            className={
                                                'h-auto inline-flex items-center min-h-6 whitespace-nowrap'
                                            }
                                            variant={'ghost'}
                                            size={'sm'}
                                        >
                                            {formatSecondsToHHMMSS(
                                                Number(endTime),
                                            )}
                                        </Button>
                                    }
                                </>
                            )}
                        </>
                    </span>
                }
            </NodeViewWrapper>
        )
    }
    const youtubeReferenceContent = (
        <div
            data-inline-youtube-embed={
                shouldRenderInlineYoutubeEmbed ? 'true' : undefined
            }
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            data-reference-loading={undefined}
            className={cn(
                'group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted',
                cn(
                    `memex-reference-pill--big-youtube w-full py-0.5 px-3 gap-1 justify-between bg-muted ${primary}`,
                    shouldRenderInlineYoutubeEmbed &&
                        'flex-col items-stretch p-0 gap-0 overflow-hidden',
                ),
            )}
        >
            <>
                {
                    <Button
                        data-reference-primary-action={true}
                        onClick={(event) =>
                            youtubeLogic.seekToTime(event, startTime)
                        }
                        variant={'ghost'}
                        size="icon-xs"
                        aria-label={'Open YouTube reference'}
                    />
                }

                {shouldRenderInlineYoutubeEmbed && youtubeId != null ? (
                    <div
                        className={
                            'relative w-full aspect-video overflow-hidden bg-background border-b'
                        }
                    >
                        <>
                            {
                                // oxlint-disable-next-line react/iframe-missing-sandbox -- YouTube embed player requires both scripts and same-origin access to play and receive postMessage seek commands
                                <iframe
                                    ref={inlineYoutubeIframeRef}
                                    data-memex-inline-youtube-player={'true'}
                                    src={buildInlineYoutubeEmbedUrl({
                                        youtubeId,
                                        startTime: firstReferencedTime,
                                    })}
                                    title={
                                        typeof title === 'string' &&
                                        title.trim()
                                            ? `YouTube video: ${title.trim()}`
                                            : 'Referenced YouTube video'
                                    }
                                    loading={'lazy'}
                                    allow={
                                        'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share'
                                    }
                                    referrerPolicy={
                                        'strict-origin-when-cross-origin'
                                    }
                                    allowFullScreen={true}
                                    className={
                                        'absolute inset-0 size-full border-0'
                                    }
                                />
                            }
                        </>
                    </div>
                ) : null}
                {
                    <div
                        className={cn(
                            'flex items-center w-full min-w-0 gap-1 justify-between',
                            shouldRenderInlineYoutubeEmbed &&
                                'min-h-8 px-3 py-0.5',
                        )}
                    >
                        <>
                            {
                                <div
                                    className={
                                        'flex items-center gap-2 flex-1 overflow-hidden'
                                    }
                                >
                                    <>
                                        {
                                            <div
                                                className={`memex-reference-icon flex items-center justify-center size-5 ${primary}`}
                                            >
                                                <>
                                                    {hovered &&
                                                    editor.isEditable ? (
                                                        <Button
                                                            onClick={(e) => {
                                                                e.stopPropagation()
                                                                deleteNode()
                                                            }}
                                                            variant={
                                                                'secondary'
                                                            }
                                                            size={'icon-sm'}
                                                        >
                                                            <XIcon className="shrink-0" />
                                                        </Button>
                                                    ) : (
                                                        <Icon
                                                            originalImage
                                                            icon="youtubeLogo"
                                                            size="20px"
                                                        />
                                                    )}
                                                </>
                                            </div>
                                        }
                                        {
                                            <span
                                                className={cn(
                                                    'text-sm',
                                                    'memex-reference-title truncate',
                                                )}
                                            >
                                                <>
                                                    {isError
                                                        ? 'Reference not found'
                                                        : title}
                                                </>
                                            </span>
                                        }
                                    </>
                                </div>
                            }
                            {!isError &&
                                startTime !== null &&
                                startTime !== undefined && (
                                    <div
                                        className={
                                            'flex items-center gap-1.5 shrink-0'
                                        }
                                    >
                                        <>
                                            {speakerId != null &&
                                                String(speakerId).trim() && (
                                                    <Badge
                                                        className={
                                                            'inline-flex items-center justify-center w-3.5 h-4 min-w-3.5 box-border whitespace-nowrap'
                                                        }
                                                    >
                                                        <>
                                                            {String(
                                                                speakerId,
                                                            ).trim()}
                                                        </>
                                                    </Badge>
                                                )}
                                            {shouldRenderInlineYoutubeEmbed ? (
                                                <Button
                                                    type={'button'}
                                                    onClick={(event) =>
                                                        youtubeLogic.seekToTime(
                                                            event,
                                                            startTime,
                                                        )
                                                    }
                                                    aria-label={`Jump to start time ${formatSecondsToHHMMSS(Number(startTime))}`}
                                                    className={
                                                        'h-auto whitespace-normal'
                                                    }
                                                    variant={'ghost'}
                                                    size={'sm'}
                                                >
                                                    {formatSecondsToHHMMSS(
                                                        Number(startTime),
                                                    )}
                                                </Button>
                                            ) : (
                                                <Badge>
                                                    {formatSecondsToHHMMSS(
                                                        Number(startTime),
                                                    )}
                                                </Badge>
                                            )}
                                            {endTime !== null &&
                                                endTime !== undefined && (
                                                    <Button
                                                        type={'button'}
                                                        onClick={(event) =>
                                                            youtubeLogic.seekToTime(
                                                                event,
                                                                endTime,
                                                            )
                                                        }
                                                        aria-label={`Jump to end time ${formatSecondsToHHMMSS(Number(endTime))}`}
                                                        className={
                                                            'h-auto whitespace-normal'
                                                        }
                                                        variant={'ghost'}
                                                        size={'sm'}
                                                    >
                                                        {formatSecondsToHHMMSS(
                                                            Number(endTime),
                                                        )}
                                                    </Button>
                                                )}
                                        </>
                                    </div>
                                )}
                        </>
                    </div>
                }
            </>
        </div>
    )
    return (
        <NodeViewWrapper
            className="memex-reference"
            type="youtube-range-selector"
            data-content-id={contentId}
        >
            {resolvedData.referenceType === 'youtube-screenshot' && (
                <div
                    className={
                        'w-full aspect-video bg-muted overflow-hidden relative flex items-center justify-center mb-2'
                    }
                >
                    <>
                        {imageLoadFailed ? (
                            <Empty className="absolute inset-0">
                                <>
                                    <EmptyTitle>
                                        Screenshot unavailable
                                    </EmptyTitle>
                                    {
                                        <div
                                            className={cn(
                                                'text-sm',
                                                'max-w-64',
                                            )}
                                        >
                                            <>
                                                {recoveryState.canRetryOnCurrentPage
                                                    ? 'Regenerate this frame from the current YouTube video.'
                                                    : 'This screenshot can only be regenerated from the original YouTube video.'}
                                            </>
                                        </div>
                                    }
                                    {recoveryState.canRetryOnCurrentPage ? (
                                        <Button
                                            onClick={
                                                youtubeLogic.retryScreenshot
                                            }
                                            variant={'default'}
                                            size={'sm'}
                                            disabled={
                                                retryScreenshotState ===
                                                'running'
                                            }
                                        >
                                            {retryScreenshotState === 'running'
                                                ? 'Retrying...'
                                                : 'Retry screenshot'}
                                        </Button>
                                    ) : (
                                        <Button
                                            onClick={
                                                youtubeLogic.openSourceVideo
                                            }
                                            variant={'outline'}
                                            size={'sm'}
                                        >
                                            {'Open video'}
                                        </Button>
                                    )}
                                </>
                            </Empty>
                        ) : (
                            <>
                                {isImageLoading && (
                                    <Spinner
                                        role={'status'}
                                        aria-label={'Loading'}
                                    />
                                )}
                                {
                                    <img
                                        src={imageSrc}
                                        alt={''}
                                        onLoad={imageLogic.handleImageLoad}
                                        onError={() =>
                                            imageLogic.handleImageError(
                                                cachedDataUrl,
                                            )
                                        }
                                        className={
                                            'w-full h-auto block object-contain'
                                        }
                                        style={{
                                            display: isImageLoading
                                                ? 'none'
                                                : 'block',
                                        }}
                                    />
                                }
                            </>
                        )}
                    </>
                </div>
            )}
            {youtubeReferenceContent}
        </NodeViewWrapper>
    )
}

export const ImagePill: FC<
    MentionPillProps & {
        mode: 'big' | 'small'
    }
> = ({ node, editor, deleteNode, resolvedData, mode }) => {
    const { logic } = useLogic({
        LogicClass: ImageReferencePillLogic,
        deps: {},
    })
    const { image: imageLogic } = logic.plugins
    const imageState = useLogicState(imageLogic)
    const { hovered, imageSrc, isImageLoading, imageLoadFailed } = imageState
    const { setHovered } = imageLogic
    const contentId = node.attrs.contentId
    const { services, globalLogic, bgModules } = useMemexEditorRuntime()
    const globalState = useLogicState(globalLogic)
    const globalUserId = globalState.user?.id
    const isEditable = editor.isEditable
    const { assetUserId } = useContext(MemexEditorContext)
    const userId = assetUserId ?? globalUserId
    const imageId =
        (node.attrs.imageId as string | null) ||
        (resolvedData?.imageId as string | null) ||
        null
    const contentEntitiesById = useReferencePillContentEntities([
        contentId,
        imageId,
    ])
    const contentEntity = resolveContentEntityByAnyId<SelectorEntity>(
        contentEntitiesById,
        contentId,
    )
    const selectorImageId =
        contentEntity?.type === 'selector'
            ? ((
                  contentEntity as SelectorEntity & {
                      image_id?: string
                      image?: string
                  }
              ).image_id ??
              (
                  contentEntity as SelectorEntity & {
                      image?: string
                  }
              ).image)
            : undefined
    const imageLookupId = imageId ?? selectorImageId ?? contentId
    const cachedEntity = resolveContentEntityByAnyId<ImageContentEntity>(
        contentEntitiesById,
        imageLookupId,
    )
    const resolvedImageId = getCanonicalImageId(cachedEntity, imageLookupId)
    const imageUrl =
        (node.attrs.imageUrl as string | null) ||
        (resolvedData?.imageUrl as string | null) ||
        (userId && resolvedImageId
            ? getPublicImageUrl(
                  {
                      userId,
                      imageId: resolvedImageId,
                  },
                  services.runtimeConfig,
              )
            : null) ||
        null
    const cachedDataUrl = cachedEntity?.original_url?.startsWith('data:')
        ? cachedEntity.original_url
        : cachedEntity?.source_url?.startsWith('data:')
          ? cachedEntity.source_url
          : imageUrl?.startsWith('data:')
            ? imageUrl
            : null
    useResolvedImageCandidateWithBgModules(
        cachedDataUrl ? undefined : (imageUrl ?? undefined),
        bgModules,
        {
            enabled: mode !== 'small',
            onChange: ({ resolvedSrc, status }) =>
                imageLogic.handleResolvedImageChange({
                    sourceUrl: imageUrl,
                    cachedDataUrl,
                    status,
                    resolvedSrc,
                    missingSourceIsError: false,
                }),
        },
    )
    const comment =
        (node.attrs.comment as string | null) ||
        (resolvedData?.comment as string | null) ||
        ''
    const isError = comment === 'Upload failed'
    const isUploading = !isError && !!imageSrc && imageSrc.startsWith('blob:')
    const canScrollToImageSelector = contentEntity?.type === 'selector'
    if (mode === 'small') {
        return (
            <NodeViewWrapper className="memex-reference" type="image">
                {
                    <div
                        className={cn(
                            'group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted',
                            'memex-reference-pill--small-image w-fit h-5 py-0 px-4 text-sm inline-flex',
                        )}
                    >
                        <>
                            <span>🖼</span>
                        </>
                    </div>
                }
            </NodeViewWrapper>
        )
    }
    return (
        <NodeViewWrapper
            className="memex-reference"
            type="image"
            data-content-id={contentId}
        >
            {
                <div
                    onMouseEnter={() => setHovered(true)}
                    onMouseLeave={() => setHovered(false)}
                    className={`relative w-full overflow-hidden box-border border border-border bg-muted min-h-36 flex items-center justify-center cursor-default ${primary}`}
                >
                    <>
                        {canScrollToImageSelector && (
                            <Button
                                data-reference-primary-action={true}
                                onClick={(event) =>
                                    imageLogic.scrollToImageSelector(event, {
                                        canScrollToImageSelector,
                                        contentId,
                                        navigation:
                                            createReferenceNavigation(
                                                globalLogic,
                                            ),
                                        runtimeConfig: services.runtimeConfig,
                                    })
                                }
                                variant={'ghost'}
                                size="icon-xs"
                                aria-label={'Show image'}
                            />
                        )}

                        {hovered && isEditable && (
                            <Button
                                onClick={(e) => {
                                    e.stopPropagation()
                                    deleteNode()
                                }}
                                className={'absolute top-2 left-2 z-1'}
                                variant={'ghost'}
                                size={'icon-xs'}
                                aria-label={'Remove image'}
                            >
                                <XIcon />
                            </Button>
                        )}
                        {imageLoadFailed ? (
                            <Empty className="absolute inset-0">
                                <>
                                    <EmptyTitle>Image unavailable</EmptyTitle>
                                    {
                                        <div
                                            className={cn(
                                                'text-sm',
                                                'max-w-64',
                                            )}
                                        >
                                            <>
                                                This image is still uploading or
                                                could not be loaded.
                                            </>
                                        </div>
                                    }
                                </>
                            </Empty>
                        ) : (
                            <>
                                {isImageLoading && (
                                    <Spinner
                                        role={'status'}
                                        aria-label={'Loading'}
                                    />
                                )}
                                {imageSrc && (
                                    <img
                                        src={imageSrc}
                                        alt={''}
                                        onLoad={imageLogic.handleImageLoad}
                                        onError={() =>
                                            imageLogic.handleImageError(
                                                cachedDataUrl,
                                            )
                                        }
                                        className={
                                            'w-full h-auto block object-contain'
                                        }
                                        style={{
                                            display: isImageLoading
                                                ? 'none'
                                                : 'block',
                                        }}
                                    />
                                )}
                                {!imageSrc && !isImageLoading && (
                                    <div
                                        className={cn(
                                            'text-sm',
                                            'text-muted-foreground',
                                        )}
                                    >
                                        No image
                                    </div>
                                )}
                            </>
                        )}
                        {isUploading && (
                            <div
                                className={
                                    'absolute inset-0 bg-background text-foreground flex items-center justify-center text-xs'
                                }
                            >
                                <>Uploading…</>
                            </div>
                        )}
                        {isError && (
                            <div
                                className={
                                    'absolute inset-0 bg-background text-foreground flex items-center justify-center text-xs'
                                }
                            >
                                <>Error uploading</>
                            </div>
                        )}
                    </>
                </div>
            }
        </NodeViewWrapper>
    )
}
const DrawingPill: FC<MentionPillProps> = ({
    node,
    editor,
    deleteNode,
    resolvedData,
}) => {
    const { browserDeviceInfo } = useMemexEditorRuntime().uiCapabilities.editor
    const tooltipDeviceInfo = useSyncExternalStore(
        browserDeviceInfo.subscribe,
        browserDeviceInfo.getSnapshot,
        browserDeviceInfo.getServerSnapshot,
    )

    const { logic: hoverLogic, state: hoverState } = useLogic({
        LogicClass: ReferenceHoverLogic,
        deps: {},
    })
    const { hovered } = hoverState
    const { globalLogic, services } = useMemexEditorRuntime()
    const contentId =
        (node.attrs.contentId as string | null) ??
        (resolvedData?.contentId as string | null)
    const showRemoveDrawing = hovered && editor.isEditable
    return (
        <NodeViewWrapper
            className="memex-reference"
            type="drawing"
            data-content-id={contentId}
        >
            <LazyTooltip
                delay={0}
                closeDelay={0}
                render={
                    <Badge
                        onMouseEnter={() => hoverLogic.setHovered(true)}
                        onMouseLeave={() => hoverLogic.setHovered(false)}
                        className={`inline-flex items-center justify-center h-6 mx-0.5 p-0 ${primary}`}
                    >
                        <>
                            {
                                <Button
                                    data-reference-primary-action={true}
                                    onClick={(event) =>
                                        hoverLogic.scrollToReferenceFromEvent(
                                            event,
                                            {
                                                contentId,
                                                navigation:
                                                    createReferenceNavigation(
                                                        globalLogic,
                                                    ),
                                                runtimeConfig:
                                                    services.runtimeConfig,
                                            },
                                        )
                                    }
                                    variant={'ghost'}
                                    size="icon-xs"
                                    aria-label={'Show drawing'}
                                />
                            }

                            {showRemoveDrawing ? (
                                <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    onClick={(event) => {
                                        event.preventDefault()
                                        event.stopPropagation()
                                        deleteNode()
                                    }}
                                    aria-label="Remove drawing"
                                >
                                    <XIcon size="12px" className="shrink-0" />
                                </Button>
                            ) : (
                                <PencilIcon size="14px" className="shrink-0" />
                            )}
                        </>
                    </Badge>
                }
                disabled={!tooltipDeviceInfo.shouldUseHoverInteractions}
                disableHoverablePopup
                content={'Show drawing'}
            />
        </NodeViewWrapper>
    )
}
export const TextSelectorPill: FC<
    MentionPillProps & {
        mode: 'big' | 'small'
    }
> = ({
    node,
    editor,
    deleteNode,
    resolvedData,
    isLoading,
    isError,
    resolvedType,
    mode,
}) => {
    const { highlight, title, favicon, contentId, selectorId, content } = {
        ...node.attrs,
        ...resolvedData,
    }
    const { globalLogic, services, uiCapabilities } = useMemexEditorRuntime()
    const openResultSurface = useContext(OpenSearchResultSurfaceContext)
    const contentEntityResolver = useMemexContentEntityResolver()
    const {
        currentContentEntityId: contextCurrentContentEntityId,
        highlightQuery,
        onReferenceActivate,
        renderNestedContent,
    } = useContext(MemexEditorContext)
    const highlightGlobalState = useLogicState(globalLogic)
    const highlightSettingsState = useLogicState(globalLogic.plugins.settings)
    const currentContentEntityId =
        contextCurrentContentEntityId ??
        (typeof highlightGlobalState.currentContentEntity === 'string'
            ? highlightGlobalState.currentContentEntity
            : undefined)
    const externalReferenceCounters = useContext(
        ExternalReferenceCountersContext,
    )
    const referenceCounter =
        externalReferenceCounters?.[selectorId ?? contentId]
    const contentEntities = useReferencePillContentEntities([
        selectorId ?? contentId,
        currentContentEntityId,
    ])
    const selectorEntity = resolveReferencePillEntity<SelectorEntity>(
        contentEntities,
        contentEntityResolver,
        selectorId ?? contentId ?? undefined,
    )
    const selector = selectorEntity?.type === 'selector' ? selectorEntity : null
    const selectorType = selector?.selector_type
    const pdfTextMarkupType = getPdfTextMarkupType(selector)
    const highlightColorValue =
        selector != null
            ? uiCapabilities.editor.resolveSelectorHighlightColorValue({
                  selector,
                  isLinkedToCurrentUser: () =>
                      selector.user_id?.trim() != null &&
                      selector.user_id.trim() === highlightGlobalState.user?.id,
                  highlightColors:
                      highlightSettingsState.settings?.highlightColors,
                  publicUserProfilesById:
                      highlightGlobalState.publicUserProfilesById,
              })
            : undefined
    const shouldShowReferenceTitle =
        Boolean(title && contentId) &&
        shouldShowTextSelectorReferenceTitle({
            contentEntities,
            currentContentEntityId,
            selectorContentId: selectorId ?? contentId,
            annotationContent: editor.getJSON(),
        })
    const text = content
        ? extractTextFromTiptapJSON({
              content,
          })
        : highlight
    const nestedSelectorContent = content
        ? stripTrailingEmptyParagraphsFromSelectorContent(content)
        : content
    const shouldRenderMarkdownTable = hasTextSelectorMarkdownTable(text)
    const { logic: textSelectorLogic } = useLogic({
        LogicClass: TextSelectorPillLogic,
        deps: { referencePopoutEvents, mobileBrowser: services.mobileBrowser },
        inputs: {
            nodeAttrs: node.attrs,
            resolvedData,
            resolvedType,
            selectorId,
            contentId,
            selector,
            selectorType,
            onReferenceActivate,
            navigation: createReferenceNavigation(globalLogic),
            runtimeConfig: services.runtimeConfig,
        },
    })
    const { popout: popoutLogic } = textSelectorLogic.plugins
    const popoutState = useLogicState(popoutLogic)
    const { showPopout } = popoutState
    const { setIconElement } = popoutLogic
    const { iconElement } = popoutState
    const setShowPopout = (show: boolean) =>
        show ? popoutLogic.openPopout() : popoutLogic.closePopout()
    const closePopout = () => {
        popoutLogic.closePopout()
    }
    const clearScheduledPopoutClose = popoutLogic.clearScheduledClose
    const referenceOverlay = useOverlay({
        kind: 'popover',
        isOpen: showPopout && mode !== 'small',
        targetRef: iconElement,
        placement: 'top',
        offset: 8,
        onClose: () => setShowPopout(false),
    })
    const mixedReferenceOverlay = useOverlay({
        kind: selectorType === 'text_chunk' ? 'preview-card' : 'popover',
        isOpen: showPopout && mode === 'small',
        targetRef: iconElement,
        placement: 'top',
        offset: 8,
        onClose: closePopout,
        restoreFocus: selectorType !== 'text_chunk',
    })
    if (mode === 'small') {
        return (
            <NodeViewWrapper
                className="memex-reference flex h-9 items-center whitespace-normal"
                type="text-selector"
                data-content-id={contentId}
            >
                {
                    <div
                        ref={setIconElement}
                        onMouseEnter={textSelectorLogic.handleSmallMouseEnter}
                        onMouseLeave={textSelectorLogic.handleSmallMouseLeave}
                        className={cn(
                            'group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted',
                            `memex-reference-pill--small-text-selector ${timestampBadgeStyles} py-1 px-3.5 mx-0.5 my-0 relative w-fit ${primary}`,
                        )}
                    >
                        <>
                            {
                                <Button
                                    data-reference-primary-action={true}
                                    onClick={
                                        textSelectorLogic.handleSmallPrimaryClick
                                    }
                                    variant={'ghost'}
                                    size="icon-xs"
                                    aria-label={'Open text reference'}
                                />
                            }

                            {referenceCounter}
                        </>
                    </div>
                }
                {showPopout && iconElement && (
                    <Popover {...mixedReferenceOverlay.rootProps} modal={false}>
                        <PopoverPopup
                            anchor={iconElement}
                            {...mixedReferenceOverlay.positionProps}
                            portalProps={mixedReferenceOverlay.portalProps}
                            {...mixedReferenceOverlay.popupProps}
                            {...mixedReferenceOverlay.focusProps}
                            onMouseEnter={clearScheduledPopoutClose}
                            onMouseLeave={closePopout}
                            padding="none"
                            className="w-80 overflow-hidden"
                        >
                            {
                                <div className="w-full min-w-0">
                                    <>
                                        <UniversalResultCard
                                            disableActions
                                            frameless
                                            contentId={contentId}
                                            onClick={(event) =>
                                                popoutLogic.openPreviewContent({
                                                    event,
                                                    contentId,
                                                    navigation:
                                                        createReferenceNavigation(
                                                            globalLogic,
                                                        ),
                                                    runtimeConfig:
                                                        services.runtimeConfig,
                                                    openSearchResult:
                                                        uiCapabilities.search
                                                            .openSearchResult,
                                                    surface: openResultSurface,
                                                })
                                            }
                                        />
                                    </>
                                </div>
                            }
                        </PopoverPopup>
                    </Popover>
                )}
            </NodeViewWrapper>
        )
    }
    if (isLoading) {
        return (
            <NodeViewWrapper
                className="memex-reference"
                type="text-selector"
                data-content-id={contentId}
            >
                {
                    <div
                        data-reference-loading={'true'}
                        className={cn(
                            'group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted',
                            `memex-reference-pill--big-text-selector w-full mt-0 mx-0 mb-1 p-0 box-border flex-col items-start gap-0 relative rounded-s-sm rounded-e-xl bg-accent min-h-16 ${primary}`,
                        )}
                    />
                }
            </NodeViewWrapper>
        )
    }
    const bigTextSelectorContent = (
        <div
            ref={setIconElement}
            data-reference-loading={undefined}
            className={cn(
                'group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted',
                `memex-reference-pill--big-text-selector w-full mt-0 mx-0 mb-1 p-0 box-border flex-col items-start gap-0 relative rounded-s-sm rounded-e-xl bg-muted ${primary}`,
            )}
        >
            <>
                {
                    <Button
                        data-reference-primary-action={true}
                        onClick={textSelectorLogic.handleBigPrimaryClick}
                        variant={'ghost'}
                        size="icon-xs"
                        aria-label={'Open text reference'}
                    />
                }

                {editor.isEditable && (
                    <GlassButton
                        onClick={(e) => {
                            e.stopPropagation()
                            deleteNode()
                        }}
                        data-reference-floating-action={true}
                        className="absolute -top-2 -right-2 z-10 invisible group-hover:visible group-focus-within:visible"
                        aria-label={'Remove highlight'}
                        size={'icon-xs'}
                    >
                        <XIcon />
                    </GlassButton>
                )}
                {isError ? (
                    <span
                        className={cn(
                            'text-sm',
                            'memex-reference-title truncate',
                        )}
                    >
                        <>Reference not found</>
                    </span>
                ) : (
                    <>
                        {
                            <div
                                className={
                                    'memex-reference-pill__text-selection flex items-stretch w-full gap-3'
                                }
                            >
                                <>
                                    {
                                        <div
                                            data-testid="text-selector-highlight-bar"
                                            className={
                                                'w-1 shrink-0 block rounded-s-sm bg-border'
                                            }
                                            style={
                                                highlightColorValue
                                                    ? {
                                                          backgroundColor:
                                                              highlightColorValue,
                                                      }
                                                    : undefined
                                            }
                                        />
                                    }
                                    {
                                        <div
                                            className={
                                                'flex flex-1 min-w-0 flex-col py-2 pe-3'
                                            }
                                        >
                                            <>
                                                {
                                                    <div
                                                        className={cn(
                                                            'flex min-w-0 flex-1 text-muted-foreground text-base',
                                                            NESTED_QUOTE_DOCUMENT_CLASS_NAME,
                                                            pdfTextMarkupType ===
                                                                'strikeout' &&
                                                                'line-through',
                                                            (pdfTextMarkupType ===
                                                                'underline' ||
                                                                pdfTextMarkupType ===
                                                                    'squiggly') &&
                                                                'underline',
                                                            pdfTextMarkupType ===
                                                                'squiggly' &&
                                                                'decoration-wavy',
                                                        )}
                                                    >
                                                        <>
                                                            {shouldRenderMarkdownTable ? (
                                                                <TextSelectorMarkdownQuote
                                                                    text={text}
                                                                />
                                                            ) : content ? (
                                                                renderNestedContent ? (
                                                                    renderNestedContent(
                                                                        {
                                                                            content:
                                                                                nestedSelectorContent,
                                                                            selectorId,
                                                                            highlightQuery,
                                                                        },
                                                                    )
                                                                ) : (
                                                                    text
                                                                )
                                                            ) : typeof highlight ===
                                                                  'string' &&
                                                              renderNestedContent ? (
                                                                renderNestedContent(
                                                                    {
                                                                        content:
                                                                            getTextSelectorHighlightContent(
                                                                                highlight,
                                                                            ),
                                                                        selectorId,
                                                                        highlightQuery,
                                                                    },
                                                                )
                                                            ) : typeof highlight ===
                                                              'string' ? (
                                                                <TextSelectorMarkdownQuote
                                                                    text={
                                                                        highlight
                                                                    }
                                                                />
                                                            ) : (
                                                                highlight
                                                            )}
                                                        </>
                                                    </div>
                                                }
                                                {shouldShowReferenceTitle && (
                                                    <div
                                                        className={
                                                            'flex items-center gap-0.5 w-full -mt-1.5'
                                                        }
                                                    >
                                                        <>
                                                            {favicon && (
                                                                <AsyncFavicon
                                                                    url={
                                                                        favicon
                                                                    }
                                                                />
                                                            )}
                                                            {
                                                                <span
                                                                    className={cn(
                                                                        'text-sm',
                                                                        'text-muted-foreground',
                                                                        'truncate',
                                                                    )}
                                                                >
                                                                    <>{title}</>
                                                                </span>
                                                            }
                                                        </>
                                                    </div>
                                                )}
                                            </>
                                        </div>
                                    }
                                </>
                            </div>
                        }
                    </>
                )}
            </>
        </div>
    )
    return (
        <NodeViewWrapper
            className="memex-reference"
            type="text-selector"
            data-content-id={contentId}
        >
            {bigTextSelectorContent}
            {showPopout && iconElement && (
                <Popover {...referenceOverlay.rootProps} modal={false}>
                    <PopoverPopup
                        anchor={iconElement}
                        {...referenceOverlay.positionProps}
                        portalProps={referenceOverlay.portalProps}
                        {...referenceOverlay.popupProps}
                        {...referenceOverlay.focusProps}
                        padding="none"
                        className="w-80 overflow-hidden"
                    >
                        {
                            <div className="w-full min-w-0">
                                <>
                                    {
                                        <Button
                                            data-reference-primary-action={true}
                                            onClick={
                                                textSelectorLogic.scrollToHighlight
                                            }
                                            variant={'ghost'}
                                            aria-label={'Show reference'}
                                            className={'p-0'}
                                        />
                                    }

                                    <UniversalResultCard
                                        disableActions
                                        frameless
                                        contentId={contentId}
                                        onClick={(event) =>
                                            popoutLogic.openPreviewContent({
                                                event,
                                                contentId,
                                                navigation:
                                                    createReferenceNavigation(
                                                        globalLogic,
                                                    ),
                                                runtimeConfig:
                                                    services.runtimeConfig,
                                                openSearchResult:
                                                    uiCapabilities.search
                                                        .openSearchResult,
                                                surface: openResultSurface,
                                            })
                                        }
                                    />
                                </>
                            </div>
                        }
                    </PopoverPopup>
                </Popover>
            )}
        </NodeViewWrapper>
    )
}
const TagPill: FC<
    MentionPillProps & {
        mode: 'big' | 'small'
    }
> = ({ node, editor, deleteNode, resolvedData, isLoading, isError, mode }) => {
    const { highlight, title, favicon, contentId, selectorId, tagId } = {
        ...node.attrs,
        ...resolvedData,
    }
    const { logic: hoverLogic, state: hoverState } = useLogic({
        LogicClass: ReferenceHoverLogic,
        deps: {},
    })
    const { hovered } = hoverState
    const { iconRef } = hoverLogic
    const isEditable = editor.isEditable
    const { globalLogic, services } = useMemexEditorRuntime()
    const { highlightQuery } = useContext(MemexEditorContext)
    const handleScrollToHighlight = () => {
        if (!selectorId) return
        emitScrollToReference({
            globalLogic,
            runtimeConfig: services.runtimeConfig,
            contentId,
        })
    }
    return (
        <NodeViewWrapper
            className="memex-reference"
            type="text-selector"
            data-content-id={contentId}
        >
            {
                <div
                    ref={iconRef}
                    onMouseEnter={() => hoverLogic.setHovered(true)}
                    onMouseLeave={() => hoverLogic.setHovered(false)}
                    className={cn(
                        'group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted',
                        `memex-reference-pill--tag mr-1 my-0 ml-0 text-sm text-muted-foreground inline-flex py-0 px-1.5 w-fit h-6 items-center justify-center gap-1 ${primary}`,
                    )}
                >
                    <>
                        {
                            <Button
                                data-reference-primary-action={true}
                                onClick={handleScrollToHighlight}
                                variant={'ghost'}
                                size="icon-xs"
                                aria-label={'Open highlight reference'}
                            />
                        }

                        {hovered && isEditable ? (
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                onClick={(e) => {
                                    e.stopPropagation()
                                    e.preventDefault()
                                    deleteNode()
                                }}
                                aria-label="Remove highlight reference"
                            >
                                <XIcon size="12px" className="shrink-0" />
                            </Button>
                        ) : (
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                onClick={(e) => {
                                    e.stopPropagation()
                                    e.preventDefault()
                                    deleteNode()
                                }}
                                aria-label="Remove highlight reference"
                            >
                                <HashIcon size="12px" className="shrink-0" />
                            </Button>
                        )}
                        <span>{title}</span>
                    </>
                </div>
            }
        </NodeViewWrapper>
    )
}
const AsyncFavicon: FC<{
    url?: string | null
}> = ({ url }) => {
    const { bgModules, services } = useMemexEditorRuntime()
    const faviconUrl = getFaviconByUrl(url, services.runtimeConfig)
    const { resolvedSrc, status } = useResolvedImageCandidateWithBgModules(
        faviconUrl,
        bgModules,
    )
    if (!url) {
        return (
            <div
                className={`memex-reference-favicon size-4 shrink-0 ${flexCenter}`}
            >
                <>
                    <span>🔗</span>
                </>
            </div>
        )
    }
    // The favicon keeps its slot empty while it loads: the notes list already
    // shows the one loading state.
    if (status === 'loading') {
        return (
            <div
                className={`memex-reference-favicon size-4 shrink-0 ${flexCenter}`}
            />
        )
    }
    if (resolvedSrc) {
        return (
            <img
                src={resolvedSrc}
                alt={''}
                className={'memex-reference-favicon size-4 mr-1 shrink-0'}
            />
        )
    }
    return (
        <div
            className={`memex-reference-favicon size-4 shrink-0 ${flexCenter}`}
        >
            <>
                <span>🔗</span>
            </>
        </div>
    )
}
const ViewReferenceFavicon = (props: { favicon?: unknown }) => {
    const favicon =
        typeof props.favicon === 'string' ? props.favicon.trim() : ''
    if (favicon.length > 0) {
        return (
            <span
                className={cn(
                    'text-sm',
                    'inline-flex items-center justify-center size-4 shrink-0 overflow-hidden',
                )}
            >
                <>{favicon}</>
            </span>
        )
    }
    return <EyeIcon size="16px" className="shrink-0" />
}
const ViewReferencePill: FC<
    MentionPillProps & {
        mode: 'big' | 'small'
    }
> = ({ node, editor, deleteNode, resolvedData, isLoading, isError, mode }) => {
    const { title, favicon, contentId, type } = {
        ...resolvedData,
        ...node.attrs,
    }
    const { logic: hoverLogic, state: hoverState } = useLogic({
        LogicClass: ReferenceHoverLogic,
        deps: {},
    })
    const { hovered } = hoverState
    const displayTitle =
        isError || typeof title !== 'string' || title.trim().length === 0
            ? 'View'
            : title
    if (mode === 'small') {
        return (
            <NodeViewWrapper
                className="memex-reference"
                type={type}
                data-content-id={contentId}
            >
                {
                    <span
                        className={`${pill} memex-reference-pill--small-content ${timestampBadgeStyles} inline-flex w-fit gap-1.5 max-w-56 mx-0.5 ${primary}`}
                    >
                        <>
                            <ViewReferenceFavicon favicon={favicon} />
                            {
                                <span className={'max-w-48'}>
                                    <>{displayTitle}</>
                                </span>
                            }
                        </>
                    </span>
                }
            </NodeViewWrapper>
        )
    }
    if (isLoading) {
        return (
            <NodeViewWrapper
                className="memex-reference"
                type={type}
                data-content-id={contentId}
            >
                {
                    <div
                        data-reference-loading={'true'}
                        className={cn(
                            'group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted',
                            `memex-reference-pill--big-content w-full py-0.5 px-3 gap-2 bg-muted min-h-8 ${primary}`,
                        )}
                    />
                }
            </NodeViewWrapper>
        )
    }
    return (
        <NodeViewWrapper
            className="memex-reference"
            type={type}
            data-content-id={contentId}
        >
            {
                <div
                    onMouseEnter={() => hoverLogic.setHovered(true)}
                    onMouseLeave={() => hoverLogic.setHovered(false)}
                    data-reference-loading={undefined}
                    className={cn(
                        'group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted',
                        `memex-reference-pill--big-content w-full py-0.5 px-3 gap-2 bg-muted ${primary}`,
                    )}
                >
                    <>
                        {
                            <div
                                className={`memex-reference-icon flex items-center justify-center size-5 ${primary}`}
                            >
                                <>
                                    {hovered && editor.isEditable ? (
                                        <Button
                                            onClick={(event) => {
                                                event.stopPropagation()
                                                deleteNode()
                                            }}
                                            variant={'secondary'}
                                            size={'icon-sm'}
                                        >
                                            <XIcon className="shrink-0" />
                                        </Button>
                                    ) : (
                                        <ViewReferenceFavicon
                                            favicon={favicon}
                                        />
                                    )}
                                </>
                            </div>
                        }
                        {
                            <span
                                className={cn(
                                    'text-sm',
                                    'memex-reference-title truncate',
                                )}
                            >
                                <>{displayTitle}</>
                            </span>
                        }
                    </>
                </div>
            }
        </NodeViewWrapper>
    )
}
const ContentReferencePill: FC<
    MentionPillProps & {
        mode: 'big' | 'small'
    }
> = ({ node, editor, deleteNode, resolvedData, isLoading, isError, mode }) => {
    const { title, favicon, url, text, contentId, type, referenceType } = {
        ...resolvedData,
        ...node.attrs,
    }
    const chatMessageId = node.attrs.chatMessageId as string | null
    const { events, globalLogic, services, uiCapabilities } =
        useMemexEditorRuntime()
    const { logic } = useLogic({
        LogicClass: ReferencePopoutLogic,
        deps: { referencePopoutEvents, mobileBrowser: services.mobileBrowser },
    })
    const { popout: popoutLogic } = logic.plugins
    const popoutState = useLogicState(popoutLogic)
    const { showPopout } = popoutState
    const { logic: hoverLogic, state: hoverState } = useLogic({
        LogicClass: ReferenceHoverLogic,
        deps: {},
    })
    const { hovered } = hoverState
    const { setIconElement } = popoutLogic
    const { iconElement } = popoutState
    const isEditable = editor.isEditable
    const setShowPopout = (show: boolean) =>
        show ? popoutLogic.openPopout() : popoutLogic.closePopout()
    const openResultSurface = useContext(OpenSearchResultSurfaceContext)
    const isTweet = referenceType === 'twitter'
    const isYoutube = referenceType === 'youtube'
    const isChatReference =
        referenceType === 'chat-thread' || referenceType === 'chat-message'
    const isChatMessage = referenceType === 'chat-message'
    const externalReferenceCounters = useContext(
        ExternalReferenceCountersContext,
    )
    const referenceCounter = externalReferenceCounters?.[contentId]
    const pillEntities = useReferencePillContentEntities([
        node.attrs.selectorId ?? contentId,
    ])
    const youtubeSegmentReferenceLabel = getYoutubeSegmentReferenceLabel({
        contentEntities: pillEntities,
        selectorId:
            typeof node.attrs.selectorId === 'string'
                ? node.attrs.selectorId
                : null,
        contentId: typeof contentId === 'string' ? contentId : null,
    })
    const favicon_url = getFaviconByUrl(url, services.runtimeConfig)
    const referenceOverlay = useOverlay({
        kind: 'popover',
        isOpen: showPopout,
        targetRef: iconElement,
        placement: 'top',
        offset: 8,
        onClose: () => setShowPopout(false),
    })
    if (mode === 'small') {
        return (
            <NodeViewWrapper
                className="memex-reference"
                type={type}
                data-content-id={contentId}
            >
                {
                    <div
                        ref={setIconElement}
                        className={cn(
                            'group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted',
                            `memex-reference-pill--small-content ${timestampBadgeStyles} w-fit mx-0.5 my-0 border-0 cursor-pointer ${primary}`,
                        )}
                    >
                        <>
                            {
                                <Button
                                    data-reference-primary-action={true}
                                    onClick={(event) =>
                                        popoutLogic.openChatMessageOrTogglePopout(
                                            event,
                                            {
                                                isChatMessage,
                                                contentId,
                                                chatMessageId,
                                                events,
                                            },
                                        )
                                    }
                                    variant={'ghost'}
                                    size="icon-xs"
                                    aria-label={'Open content reference'}
                                />
                            }

                            {youtubeSegmentReferenceLabel != null ? (
                                <Badge size="sm">
                                    <>{youtubeSegmentReferenceLabel}</>
                                </Badge>
                            ) : referenceCounter != null ? (
                                <Badge size="sm">
                                    <>{referenceCounter}</>
                                </Badge>
                            ) : isChatReference ? (
                                <MessageSquareIcon
                                    size="16px"
                                    className="shrink-0"
                                />
                            ) : (
                                <AsyncFavicon url={favicon} />
                            )}
                        </>
                    </div>
                }
                {showPopout && iconElement && (
                    <Popover {...referenceOverlay.rootProps} modal={false}>
                        <PopoverPopup
                            anchor={iconElement}
                            {...referenceOverlay.positionProps}
                            portalProps={referenceOverlay.portalProps}
                            {...referenceOverlay.popupProps}
                            {...referenceOverlay.focusProps}
                            padding="none"
                            className="w-80 overflow-hidden"
                        >
                            {
                                <div className="w-full min-w-0">
                                    <>
                                        <UniversalResultCard
                                            disableActions
                                            frameless
                                            contentId={contentId}
                                            onClick={(event) =>
                                                popoutLogic.openPreviewContent({
                                                    event,
                                                    contentId,
                                                    navigation:
                                                        createReferenceNavigation(
                                                            globalLogic,
                                                        ),
                                                    runtimeConfig:
                                                        services.runtimeConfig,
                                                    openSearchResult:
                                                        uiCapabilities.search
                                                            .openSearchResult,
                                                    surface: openResultSurface,
                                                })
                                            }
                                        />
                                    </>
                                </div>
                            }
                        </PopoverPopup>
                    </Popover>
                )}
            </NodeViewWrapper>
        )
    }
    if (isLoading) {
        return (
            <NodeViewWrapper
                className="memex-reference"
                type={type}
                data-content-id={contentId}
            >
                {
                    <div
                        data-reference-loading={'true'}
                        className={cn(
                            'group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted',
                            `memex-reference-pill--big-content w-full py-0.5 px-3 gap-2 bg-muted min-h-8 ${primary}`,
                        )}
                    />
                }
            </NodeViewWrapper>
        )
    }
    return (
        <NodeViewWrapper
            className="memex-reference"
            type={type}
            data-content-id={contentId}
        >
            {
                <div
                    ref={setIconElement}
                    onMouseEnter={() => hoverLogic.setHovered(true)}
                    onMouseLeave={() => hoverLogic.setHovered(false)}
                    data-reference-loading={undefined}
                    className={cn(
                        'group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted',
                        `memex-reference-pill--big-content w-full py-0.5 px-3 gap-2 bg-muted ${primary}`,
                    )}
                >
                    <>
                        {
                            <Button
                                data-reference-primary-action={true}
                                onClick={(event) =>
                                    popoutLogic.openChatMessageOrTogglePopout(
                                        event,
                                        {
                                            isChatMessage,
                                            contentId,
                                            chatMessageId,
                                            events,
                                        },
                                    )
                                }
                                variant={'ghost'}
                                size="icon-xs"
                                aria-label={'Open content reference'}
                            />
                        }

                        {
                            <div
                                className={`memex-reference-icon flex items-center justify-center size-5 ${primary}`}
                            >
                                <>
                                    {hovered && isEditable && (
                                        <Button
                                            onClick={(e) => {
                                                e.stopPropagation()
                                                deleteNode()
                                            }}
                                            variant={'secondary'}
                                            size={'icon-sm'}
                                        >
                                            <XIcon className="shrink-0" />
                                        </Button>
                                    )}
                                    <div
                                        className={
                                            hovered && isEditable
                                                ? 'hidden'
                                                : 'flex items-center justify-center'
                                        }
                                        style={{
                                            display:
                                                hovered && isEditable
                                                    ? 'none'
                                                    : 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                        }}
                                    >
                                        {isTweet ? (
                                            <Icon
                                                icon="xLogo"
                                                size="16px"
                                                originalImage
                                            />
                                        ) : isYoutube ? (
                                            <Icon
                                                icon="youtubeLogo"
                                                size="22px"
                                                originalImage
                                            />
                                        ) : isChatReference ? (
                                            <MessageSquareIcon
                                                size="16px"
                                                className="shrink-0"
                                            />
                                        ) : (
                                            <AsyncFavicon url={url} />
                                        )}
                                    </div>
                                </>
                            </div>
                        }
                        {
                            <span
                                className={cn(
                                    'text-sm',
                                    'memex-reference-title truncate',
                                )}
                            >
                                <>
                                    {isError
                                        ? 'Reference not found'
                                        : isTweet && text
                                          ? text
                                          : title}
                                </>
                            </span>
                        }
                    </>
                </div>
            }
            {showPopout && iconElement && (
                <Popover {...referenceOverlay.rootProps} modal={false}>
                    <PopoverPopup
                        anchor={iconElement}
                        {...referenceOverlay.positionProps}
                        portalProps={referenceOverlay.portalProps}
                        {...referenceOverlay.popupProps}
                        {...referenceOverlay.focusProps}
                        padding="none"
                        className="w-80 overflow-hidden"
                    >
                        {
                            <div className="w-full min-w-0">
                                <>
                                    <UniversalResultCard
                                        disableActions
                                        frameless
                                        contentId={contentId}
                                        onClick={(event) =>
                                            popoutLogic.openPreviewContent({
                                                event,
                                                contentId,
                                                navigation:
                                                    createReferenceNavigation(
                                                        globalLogic,
                                                    ),
                                                runtimeConfig:
                                                    services.runtimeConfig,
                                                openSearchResult:
                                                    uiCapabilities.search
                                                        .openSearchResult,
                                                surface: openResultSurface,
                                            })
                                        }
                                    />
                                </>
                            </div>
                        }
                    </PopoverPopup>
                </Popover>
            )}
        </NodeViewWrapper>
    )
}
const AnnotationsPill: FC<
    MentionPillProps & {
        mode: 'big' | 'small'
    }
> = ({ node, editor, deleteNode, resolvedData, isLoading, isError, mode }) => {
    const { highlight, title, favicon, contentId, selectorId, content, url } = {
        ...resolvedData,
        ...node.attrs,
    }
    const { globalLogic, services, uiCapabilities } = useMemexEditorRuntime()
    const { logic } = useLogic({
        LogicClass: ReferencePopoutLogic,
        deps: { referencePopoutEvents, mobileBrowser: services.mobileBrowser },
    })
    const { popout: popoutLogic } = logic.plugins
    const popoutState = useLogicState(popoutLogic)
    const { logic: hoverLogic, state: hoverState } = useLogic({
        LogicClass: ReferenceHoverLogic,
        deps: {},
    })
    const { showPopout } = popoutState
    const { hovered } = hoverState
    const { setIconElement } = popoutLogic
    const { iconElement } = popoutState
    const isEditable = editor.isEditable
    const setShowPopout = (show: boolean) =>
        show ? popoutLogic.openPopout() : popoutLogic.closePopout()
    const openResultSurface = useContext(OpenSearchResultSurfaceContext)
    const contentEntityResolver = useMemexContentEntityResolver()
    const { renderNestedContent } = useContext(MemexEditorContext)
    const externalReferenceCounters = useContext(
        ExternalReferenceCountersContext,
    )
    const referenceCounter = externalReferenceCounters?.[contentId]
    const annotationScrollTarget = {
        contentEntityResolver,
        annotationContent: content,
        selectorId,
        contentId,
        navigation: createReferenceNavigation(globalLogic),
        runtimeConfig: services.runtimeConfig,
    }
    const referenceOverlay = useOverlay({
        kind: 'popover',
        isOpen: showPopout,
        targetRef: iconElement,
        placement: 'top',
        offset: 8,
        onClose: () => setShowPopout(false),
    })
    if (mode === 'small') {
        return (
            <NodeViewWrapper
                className="memex-reference"
                type="annotation"
                data-content-id={contentId}
            >
                {
                    <div
                        ref={setIconElement}
                        className={cn(
                            'group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted',
                            `memex-reference-pill--small-content ${timestampBadgeStyles} w-fit mx-0.5 my-0 border-0 cursor-pointer ${primary}`,
                        )}
                    >
                        <>
                            {
                                <Button
                                    data-reference-primary-action={true}
                                    onClick={(event) =>
                                        popoutLogic.openAnnotationReference(
                                            event,
                                            annotationScrollTarget,
                                        )
                                    }
                                    variant={'ghost'}
                                    size="icon-xs"
                                    aria-label={'Open content reference'}
                                />
                            }

                            {referenceCounter != null ? (
                                <Badge size="sm">
                                    <>{referenceCounter}</>
                                </Badge>
                            ) : (
                                <AsyncFavicon url={url} />
                            )}
                        </>
                    </div>
                }
                {showPopout && iconElement && (
                    <Popover {...referenceOverlay.rootProps} modal={false}>
                        <PopoverPopup
                            anchor={iconElement}
                            {...referenceOverlay.positionProps}
                            portalProps={referenceOverlay.portalProps}
                            {...referenceOverlay.popupProps}
                            {...referenceOverlay.focusProps}
                            padding="none"
                            className="w-80 overflow-hidden"
                        >
                            {
                                <div className="w-full min-w-0">
                                    <>
                                        <UniversalResultCard
                                            disableActions
                                            frameless
                                            contentId={contentId}
                                            onClick={(event) =>
                                                popoutLogic.openPreviewContent({
                                                    event,
                                                    contentId,
                                                    navigation:
                                                        createReferenceNavigation(
                                                            globalLogic,
                                                        ),
                                                    runtimeConfig:
                                                        services.runtimeConfig,
                                                    openSearchResult:
                                                        uiCapabilities.search
                                                            .openSearchResult,
                                                    surface: openResultSurface,
                                                })
                                            }
                                        />
                                    </>
                                </div>
                            }
                        </PopoverPopup>
                    </Popover>
                )}
            </NodeViewWrapper>
        )
    }
    if (isLoading) {
        return (
            <NodeViewWrapper
                className="memex-reference"
                type="annotation"
                data-content-id={contentId}
            >
                {
                    <div
                        data-reference-loading={'true'}
                        className={cn(
                            'group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted',
                            `w-full p-3 gap-2 flex-row items-center relative whitespace-nowrap overflow-hidden text-ellipsis bg-background min-h-14 ${primary}`,
                        )}
                    />
                }
            </NodeViewWrapper>
        )
    }
    return (
        <NodeViewWrapper
            className="memex-reference"
            type="annotation"
            data-content-id={contentId}
        >
            {
                <div
                    ref={setIconElement}
                    onMouseEnter={() => hoverLogic.setHovered(true)}
                    onMouseLeave={() => hoverLogic.setHovered(false)}
                    data-reference-loading={undefined}
                    className={cn(
                        'group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted',
                        `w-full p-3 gap-2 flex-row items-center relative whitespace-nowrap overflow-hidden text-ellipsis bg-background ${primary}`,
                    )}
                >
                    <>
                        {
                            <Button
                                data-reference-primary-action={true}
                                onClick={(event) =>
                                    popoutLogic.openAnnotationReference(
                                        event,
                                        annotationScrollTarget,
                                    )
                                }
                                variant={'ghost'}
                                size="icon-xs"
                                aria-label={'Open annotation reference'}
                            />
                        }

                        {
                            <div
                                className={`memex-reference-icon flex items-center justify-center size-5 ${primary}`}
                            >
                                <>
                                    {
                                        <Button
                                            data-reference-primary-action={true}
                                            onClick={(e) => {
                                                e.stopPropagation()
                                                deleteNode()
                                            }}
                                            variant={'ghost'}
                                            size="icon-xs"
                                            aria-label={'Remove reference'}
                                        />
                                    }

                                    {hovered && isEditable && (
                                        <XIcon
                                            size="14px"
                                            className="shrink-0"
                                        />
                                    )}
                                    <div
                                        className={
                                            hovered && isEditable
                                                ? 'hidden'
                                                : 'flex items-center justify-center'
                                        }
                                        style={{
                                            display:
                                                hovered && isEditable
                                                    ? 'none'
                                                    : 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                        }}
                                    >
                                        <AsyncFavicon url={url} />
                                    </div>
                                </>
                            </div>
                        }
                        {isError ? (
                            <span
                                className={cn(
                                    'text-sm',
                                    'memex-reference-title truncate',
                                )}
                            >
                                <>Reference not found</>
                            </span>
                        ) : (
                            <div
                                className={'flex flex-col gap-2 min-w-0 flex-1'}
                            >
                                <>
                                    {resolvedData.content ? (
                                        renderNestedContent ? (
                                            renderNestedContent({
                                                content: resolvedData.content,
                                                selectorId,
                                            })
                                        ) : (
                                            highlight
                                        )
                                    ) : (
                                        <div
                                            className={cn(
                                                'text-sm',
                                                'line-clamp-2',
                                            )}
                                        >
                                            <>{highlight}</>
                                        </div>
                                    )}
                                </>
                            </div>
                        )}
                    </>
                </div>
            }
            {showPopout && content && iconElement && (
                <Popover {...referenceOverlay.rootProps} modal={false}>
                    <PopoverPopup
                        anchor={iconElement}
                        {...referenceOverlay.positionProps}
                        portalProps={referenceOverlay.portalProps}
                        {...referenceOverlay.popupProps}
                        {...referenceOverlay.focusProps}
                        padding="none"
                        className="w-80 overflow-hidden"
                    >
                        {
                            <div className="w-full min-w-0">
                                <>
                                    {
                                        <Button
                                            data-reference-primary-action={true}
                                            onClick={() =>
                                                popoutLogic.scrollToAnnotationTarget(
                                                    annotationScrollTarget,
                                                )
                                            }
                                            variant={'ghost'}
                                            aria-label={'Show reference'}
                                            className={'p-0'}
                                        />
                                    }

                                    <UniversalResultCard
                                        disableActions
                                        frameless
                                        contentId={contentId}
                                        onClick={(event) =>
                                            popoutLogic.openPreviewContent({
                                                event,
                                                contentId,
                                                navigation:
                                                    createReferenceNavigation(
                                                        globalLogic,
                                                    ),
                                                runtimeConfig:
                                                    services.runtimeConfig,
                                                openSearchResult:
                                                    uiCapabilities.search
                                                        .openSearchResult,
                                                surface: openResultSurface,
                                            })
                                        }
                                    />
                                </>
                            </div>
                        }
                    </PopoverPopup>
                </Popover>
            )}
        </NodeViewWrapper>
    )
}
