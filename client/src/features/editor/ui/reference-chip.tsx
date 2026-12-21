import { referencePopoutEvents } from '../reference-popout-events'
import { useContext } from 'react'
import type { SelectorEntity } from '@app/common/features/page-interactions/types'
import type { ViewListItem } from '@app/common/features/views/types'
import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import {
    VIEW_REFERENCE_PREFIX,
    parsePrefixedReferenceId,
} from '@app/common/features/annotations/util/memex-reference-ids'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    useLogicState,
    type LogicStateStore,
} from '@/features/core/logic/use-logic-state'
import { getFaviconByUrl } from '@/utils/favicon'
import {
    UniversalResultCard,
    useResolvedImageCandidateWithBgModules,
} from '@/ui-scripts/ui-capabilities'
import { OpenSearchResultSurfaceContext } from '@/features/search/ui/search-container/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { MemexEditorContext, MemexEditorRuntimeContext } from './contexts'
import { ReferenceChipLogic } from './reference-chip-logic'
import {
    createReferenceMediaNavigation,
    createReferenceNavigation,
} from './reference-navigation'
import {
    buildReferenceRuntimeFromDisplayData,
    toStorageReference,
} from '../reference-utils'
import {
    resolveReferencePillEntity,
    useMemexContentEntityResolver,
    useReferencePillContentEntities,
} from './reference-pill-entities'
import {
    getMemexReferenceChipKind,
    MemexReferenceChipView,
    type MemexReferenceChipKind,
    type MemexReferenceChipState,
} from './reference-chip-view'

export interface MemexReferenceChipProps {
    /** Memex content, selector, chat thread, `view:` or `tag:` reference id. */
    contentId: string
    /**
     * Saved reference attrs from the message or note JSON (camelCase or
     * snake_case): selectorId, tagId, chatMessageId, chatMessageNumber,
     * searchChunkContext, startTime, endTime, and so on.
     */
    attrs?: Record<string, unknown>
    /** Citation number shown in place of the kind icon. */
    counter?: number
    /** Puts the chip on its own line. */
    block?: boolean
    /**
     * `loading` while the host still loads referenced entities; a reference
     * that is not in the cache then shows as loading, not as deleted.
     * Defaults to the surrounding editor's state, else `settled`.
     */
    resolutionState?: 'loading' | 'settled'
}

const MAX_LABEL_LENGTH = 80

const FAVICON_KINDS = new Set<MemexReferenceChipKind>([
    'page',
    'twitter',
    'youtube',
    'youtube-segment',
    'highlight',
])

function truncateLabel(label: string): string {
    const singleLine = label.replace(/\s+/g, ' ').trim()
    return singleLine.length > MAX_LABEL_LENGTH
        ? `${singleLine.slice(0, MAX_LABEL_LENGTH - 1)}…`
        : singleLine
}

function readString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function readNumber(value: unknown): number | null {
    const numberValue = typeof value === 'string' ? Number(value) : value
    return typeof numberValue === 'number' && Number.isFinite(numberValue)
        ? numberValue
        : null
}

const emptyViewsStore: LogicStateStore<{ views: readonly ViewListItem[] }> = {
    state: { views: [] },
    subscribe: () => () => {},
}

/**
 * A Memex reference as one compact inline chip. Resolves the reference
 * through the editor's entity resolver and the global content cache, shows a
 * visible deleted state, and opens the reference with the editor's reference
 * navigation. Works inside a Memex editor and anywhere under the UI context.
 */
export function MemexReferenceChip(props: MemexReferenceChipProps) {
    const editorRuntime = useContext(MemexEditorRuntimeContext)
    if (editorRuntime != null) {
        return <ResolvedReferenceChip {...props} runtime={editorRuntime} />
    }
    return <AppRuntimeReferenceChip {...props} />
}

function AppRuntimeReferenceChip(props: MemexReferenceChipProps) {
    const runtime = useUIContext()
    return (
        <MemexEditorRuntimeContext.Provider value={runtime}>
            <ResolvedReferenceChip {...props} runtime={runtime} />
        </MemexEditorRuntimeContext.Provider>
    )
}

function ResolvedReferenceChip(
    props: MemexReferenceChipProps & { runtime: ExtUIContextType },
) {
    const { runtime } = props
    const editorContext = useContext(MemexEditorContext)
    const globalState = useLogicState(runtime.globalLogic)
    const openResultSurface = useContext(OpenSearchResultSurfaceContext)
    const tagsState = useLogicState(runtime.globalLogic.plugins.tags)
    const settingsState = useLogicState(runtime.globalLogic.plugins.settings)
    const resolver = useMemexContentEntityResolver()
    const attrs = props.attrs ?? {}
    const storageAttrs = toStorageReference({
        ...attrs,
        contentId: props.contentId,
    })
    const viewId = storageAttrs.contentId
        ? parsePrefixedReferenceId(
              storageAttrs.contentId,
              VIEW_REFERENCE_PREFIX,
          )
        : null
    const viewsState = useLogicState(
        viewId ? runtime.globalLogic.plugins.views : emptyViewsStore,
    )
    const referencedView = viewsState.views?.find((view) => view.id === viewId)
    const selectorId =
        readString(attrs.selectorId) ?? readString(attrs.selector_id)
    const contentEntities = useReferencePillContentEntities([
        selectorId ?? props.contentId,
        props.contentId,
    ])
    const resolutionState =
        props.resolutionState ??
        editorContext.referenceResolutionState ??
        'settled'
    const resolved = buildReferenceRuntimeFromDisplayData({
        attrs: storageAttrs,
        editorRole: 'assistant',
        runtimeConfig: runtime.services.runtimeConfig,
        referenceResolutionState: resolutionState,
        userId: editorContext.assetUserId ?? globalState.user?.id,
        resolver,
        readTag: (id) => tagsState.tagEntities[id],
        readView: () => referencedView,
        readHighlightColors: () => settingsState.settings?.highlightColors,
    }).attrs
    const referenceType = readString(resolved.referenceType)
    const kind = getMemexReferenceChipKind(referenceType, props.contentId)
    const referencedEntity = resolveReferencePillEntity(
        contentEntities,
        resolver,
        selectorId ?? props.contentId,
    )
    const selector =
        referencedEntity?.type === 'selector'
            ? (referencedEntity as SelectorEntity)
            : null
    const targetEntity = selector
        ? resolveReferencePillEntity(
              contentEntities,
              resolver,
              selector.target_id,
          )
        : referencedEntity
    const startTime =
        readNumber(attrs.startTime ?? attrs.start_time) ??
        readNumber(resolved.startTime)
    const endTime =
        readNumber(attrs.endTime ?? attrs.end_time) ??
        readNumber(resolved.endTime)
    const chatMessageNumber = readNumber(resolved.chatMessageNumber)
    const entityTitle =
        targetEntity && 'title' in targetEntity
            ? readString(targetEntity.title)
            : null
    const title =
        (kind === 'chat-message' ? entityTitle : null) ??
        readString(resolved.title) ??
        entityTitle ??
        readString(resolved.url) ??
        ''
    const isNoteTimestamp =
        editorContext.editorContext === 'notes' &&
        referenceType === 'youtube-range-selector' &&
        startTime != null &&
        endTime == null
    const currentContentId =
        editorContext.currentContentEntityId ??
        (typeof globalState.currentContentEntity === 'string'
            ? globalState.currentContentEntity
            : null)
    // A section of the page the person is on: its title says nothing, so the
    // chip shows the section's time range or the start of its text.
    const isCurrentPageSection =
        selector != null &&
        currentContentId != null &&
        selector.target_id === currentContentId
    const sectionTimeLabel =
        kind === 'youtube-segment' && startTime != null
            ? `${formatSecondsToHHMMSS(startTime)}${
                  endTime != null ? `–${formatSecondsToHHMMSS(endTime)}` : ''
              }`
            : null
    const sectionText =
        readString(resolved.highlight) ?? readString(resolved.text)
    const currentPageSectionLabel = isCurrentPageSection
        ? (sectionTimeLabel ?? sectionText)
        : null
    const label =
        currentPageSectionLabel ??
        (kind === 'youtube-segment' && startTime != null
            ? isNoteTimestamp
                ? formatSecondsToHHMMSS(startTime)
                : `${sectionTimeLabel} ${title}`
            : kind === 'chat-message' && chatMessageNumber != null
              ? `${title} #${chatMessageNumber}`
              : title)
    const tooltip = (
        currentPageSectionLabel != null
            ? [sectionTimeLabel, sectionText]
            : [label, isNoteTimestamp ? title : null, sectionText]
    )
        .filter(Boolean)
        .join('\n\n')
    // A citation to another page shows that page's site icon in place of
    // its number.
    const faviconUrl =
        props.counter != null &&
        !isCurrentPageSection &&
        FAVICON_KINDS.has(kind)
            ? getFaviconByUrl(
                  readString(resolved.url),
                  runtime.services.runtimeConfig,
              )
            : undefined
    const favicon = useResolvedImageCandidateWithBgModules(
        faviconUrl,
        runtime.bgModules,
    ).resolvedSrc
    // A time range is its own label; a citation number next to it is noise.
    const counter =
        favicon != null ||
        (currentPageSectionLabel != null && sectionTimeLabel != null)
            ? undefined
            : props.counter
    const state: MemexReferenceChipState = resolved.isError
        ? 'missing'
        : resolved.isLoading
          ? 'loading'
          : 'resolved'
    const { logic } = useLogic({
        LogicClass: ReferenceChipLogic,
        deps: {
            referencePopoutEvents,
            mobileBrowser: runtime.services.mobileBrowser,
        },
    })
    const { popout } = logic.plugins
    const chipState = useLogicState(popout)
    const overlay = useOverlay({
        kind: 'popover',
        isOpen: chipState.showPopout,
        targetRef: chipState.iconElement,
        placement: 'top',
        offset: 8,
        onClose: popout.closePopout,
    })
    const chip = (
        <MemexReferenceChipView
            ref={(element) => popout.setIconElement(element)}
            id={selectorId ?? props.contentId}
            kind={kind}
            label={truncateLabel(label)}
            tooltip={tooltip || undefined}
            state={state}
            accessibleLabel={
                counter != null
                    ? `Reference ${counter}: ${label || kind}${
                          state === 'missing' ? ' (deleted)' : ''
                      }`
                    : undefined
            }
            counter={counter}
            {...(favicon != null ? { icon: <img src={favicon} alt="" /> } : {})}
            onActivate={(event) =>
                logic.activate(event, {
                    kind,
                    contentId: props.contentId,
                    selectorId,
                    targetContentId: selector?.target_id ?? null,
                    referenceType,
                    chatMessageId: readString(resolved.chatMessageId),
                    youtubeId: readString(resolved.youtubeId),
                    startTime,
                    endTime,
                    annotationContent: (
                        referencedEntity as { content?: unknown } | null
                    )?.content,
                    attrs: { ...attrs, ...resolved },
                    currentContentId,
                    editorContext: editorContext.editorContext,
                    onReferenceActivate: editorContext.onReferenceActivate,
                    contentEntityResolver: resolver,
                    navigation: createReferenceMediaNavigation(
                        runtime.globalLogic,
                    ),
                    services: runtime.services,
                    bgModules: runtime.bgModules,
                    events: runtime.events,
                    runtimeConfig: runtime.services.runtimeConfig,
                })
            }
        />
    )
    return (
        <>
            {props.block ? <div className="my-2.5 min-w-0">{chip}</div> : chip}
            {chipState.showPopout && chipState.iconElement && (
                <Popover {...overlay.rootProps} modal={false}>
                    <PopoverPopup
                        anchor={chipState.iconElement}
                        {...overlay.positionProps}
                        portalProps={overlay.portalProps}
                        {...overlay.popupProps}
                        {...overlay.focusProps}
                        padding="none"
                        className="w-80 overflow-hidden"
                    >
                        <UniversalResultCard
                            disableActions
                            frameless
                            contentId={selectorId ?? props.contentId}
                            onClick={(event) =>
                                popout.openPreviewContent({
                                    event,
                                    contentId: selectorId ?? props.contentId,
                                    navigation: createReferenceNavigation(
                                        runtime.globalLogic,
                                    ),
                                    runtimeConfig:
                                        runtime.services.runtimeConfig,
                                    openSearchResult:
                                        runtime.uiCapabilities.search
                                            .openSearchResult,
                                    surface: openResultSurface,
                                })
                            }
                        />
                    </PopoverPopup>
                </Popover>
            )}
        </>
    )
}
