import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import { toastManager } from '@/features/core/ui/coss/toast'
import type {
    AnnotationEntity,
    ContentEntity,
} from '@app/common/features/page-interactions/types'
import { getContentEntityReferenceIds } from '@app/common/features/page-interactions/types'
import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'
import { buildLoadedContentEntityCacheEntries } from '@/ui-scripts/content-entity-cache'
import {
    createContentEntityResolverFromState,
    type MemexContentEntityResolver,
} from '@/ui-scripts/content-entity-resolver'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type {
    SearchLogicDependencies,
    SearchResultEntity,
} from '../search-container/logic'
import { getPublicAssetUrl } from '@/utils/image-url'
import { buildAnnotationCopyText } from '@/utils/annotation-export'
import type { ClipboardServiceInterface } from '@/services/clipboard'
import { copyTextToClipboard } from '@/utils/clipboard'
import { getMemexUrl } from '@/utils/memex-url-utils'
import { resolveEntityFromCache } from '@/utils/content-entity'
import type { FrontendLogicProps } from '@/features/core/logic/types'
import {
    getMissingQuotedContentReference,
    getEntityShareUrl,
} from './result-card-references'

interface UniversalResultCardViewLogicDependencies {
    resolvedEntityKey: string
    passedEntity?: ContentEntity
    contentId?: string
    rawContentEntitiesById: Record<string, ContentEntity>
    searchBgModule?: Partial<
        Pick<
            ExtUIContextType['bgModules']['search'],
            'getNonPrivateContentEntitiesByIds'
        >
    >
    addContentEntitiesToCache?: (entities: ContentEntity[]) => void
    errorHandling?: ExtUIContextType['bgModules']['errorHandling']
    displayContext?: SearchLogicDependencies['displayContext']
    emitEvent: ExtUIContextType['events']['emitDetached']
    onSegmentClick?: (offset: number) => void
    openVideoMiniPlayer?: ExtUIContextType['globalLogic']['openVideoMiniPlayer']
}

export type UniversalResultCardCopyContext = {
    entity: SearchResultEntity
    services: ExtUIContextType['services'] | undefined
    bgModules: ExtUIContextType['bgModules'] | undefined
    contentEntitiesById: Record<string, ContentEntity>
    referencesByContentEntityId: ExtUIContextType['globalState']['referencesByContentEntityId']
    currentUserId: string | undefined
}

function buildPublicImageReferenceUrl(
    publicToken: string,
    runtimeConfig: ExtUIContextType['services']['runtimeConfig'],
): string {
    return getPublicAssetUrl(
        {
            path: `image/${encodeURIComponent(publicToken)}`,
        },
        runtimeConfig,
    )
}

interface UniversalResultCardViewLogicState {
    loadedContentEntitiesById: Record<string, ContentEntity>
    polledEntity: SearchResultEntity | null
    quoteLoadReferenceId: string | null
    quoteLoadState: TaskState
    quoteLoadError: string | null
    copyEmbeddedNoteLinkState: TaskState
    copyEmbeddedNoteLinkError: string | null
}

interface UniversalResultCardViewLogicDeps extends FrontendLogicProps<
    never,
    'browserNavigation'
> {
    initialInputs: UniversalResultCardViewLogicDependencies
}

export class UniversalResultCardViewLogic extends Logic<
    UniversalResultCardViewLogicDeps,
    UniversalResultCardViewLogicState
> {
    private lastFinishedQuoteLoadReferenceId: string | null = null
    private fallbackContentEntityResolver: {
        globalLogic: ExtUIContextType['globalLogic']
        resolver: MemexContentEntityResolver
    } | null = null

    constructor(deps: UniversalResultCardViewLogicDeps) {
        super({
            deps,
            initialState: {
                loadedContentEntitiesById: {},
                polledEntity: null,
                quoteLoadReferenceId: null,
                quoteLoadState: 'pristine',
                quoteLoadError: null,
                copyEmbeddedNoteLinkState: 'pristine',
                copyEmbeddedNoteLinkError: null,
            },
        })
    }

    openChatThread = ({
        event,
        agentSessionId,
    }: {
        event?: { stopPropagation(): void }
        agentSessionId: string
    }): void => {
        event?.stopPropagation()
        const { displayContext, emitEvent } = this.currentInputs
        if (displayContext === 'dashboard') {
            emitEvent({
                type: 'dashboardRouteRequested',
                route: 'agent-chat',
                agentSessionId,
            })
            return
        }
        emitEvent({
            type: 'sidebarOpen',
            tab: 'agent-chat',
            agentSessionId,
        })
    }

    handleYoutubeSegmentClick = ({
        offset,
        youtubeId,
    }: {
        offset: number
        youtubeId: string
    }): void => {
        const { onSegmentClick, openVideoMiniPlayer } = this.currentInputs
        if (onSegmentClick) {
            onSegmentClick(offset)
            return
        }
        if (openVideoMiniPlayer == null) {
            return
        }
        const { browserNavigation } = this.deps.services
        const targetTime = Math.floor(offset)
        const currentYoutubeId = extractYoutubeIdFromUrl(
            browserNavigation.getCurrentUrl(),
        )
        if (currentYoutubeId === youtubeId) {
            void openVideoMiniPlayer(youtubeId, targetTime)
            return
        }
        browserNavigation.openInNewTab(
            `https://www.youtube.com/watch?v=${youtubeId}&t=${targetTime}`,
        )
    }

    protected async onInitialize(): Promise<void> {
        if (this.state.quoteLoadState !== 'running') {
            // executeTask restores the previous status after an interruption.
            this.setState({
                quoteLoadReferenceId: this.lastFinishedQuoteLoadReferenceId,
            })
        }
        this.loadMissingQuotedContentOfEntity()
    }

    protected onInputsChange(
        previous: Readonly<UniversalResultCardViewLogicDependencies>,
    ): void {
        if (
            previous.resolvedEntityKey !== this.currentInputs.resolvedEntityKey
        ) {
            this.setPolledEntity(null)
        }
        this.loadMissingQuotedContentOfEntity()
    }

    private loadMissingQuotedContentOfEntity(): void {
        if (this.signal.aborted || this.state.quoteLoadState === 'running') {
            return
        }
        const {
            passedEntity,
            contentId,
            rawContentEntitiesById,
            searchBgModule,
            addContentEntitiesToCache,
        } = this.currentInputs
        const contentEntitiesById = {
            ...rawContentEntitiesById,
            ...this.state.loadedContentEntitiesById,
        }
        const entity =
            this.state.polledEntity ??
            (passedEntity ||
                (contentId
                    ? resolveEntityFromCache(contentEntitiesById, contentId)
                    : undefined))
        if (entity == null) {
            return
        }
        const missingQuotedContent = getMissingQuotedContentReference({
            entity,
            contentEntitiesById,
        })
        const getNonPrivateContentEntitiesByIds =
            searchBgModule?.getNonPrivateContentEntitiesByIds
        if (
            missingQuotedContent == null ||
            missingQuotedContent.id === this.lastFinishedQuoteLoadReferenceId ||
            getNonPrivateContentEntitiesByIds == null
        ) {
            return
        }
        const signal = this.signal
        void this.executeTask('quoteLoad', async () => {
            this.setState({ quoteLoadReferenceId: missingQuotedContent.id })
            try {
                const entities = await getNonPrivateContentEntitiesByIds({
                    ids: [missingQuotedContent.id],
                })
                if (signal.aborted) return
                const loadedEntitiesById = Object.fromEntries(
                    buildLoadedContentEntityCacheEntries(entities),
                )
                const quotedEntity = resolveEntityFromCache(
                    loadedEntitiesById,
                    missingQuotedContent.id,
                )
                if (quotedEntity?.type !== missingQuotedContent.expectedType) {
                    return
                }
                addContentEntitiesToCache?.(
                    Array.from(new Set(Object.values(loadedEntitiesById))),
                )
                this.mergeLoadedContentEntities(loadedEntitiesById)
            } catch (error) {
                if (signal.aborted) return
                this.currentInputs.errorHandling?.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'result-card:load-quoted-content',
                        errorClass: 'yellow',
                    },
                })
                throw error
            } finally {
                if (!signal.aborted) {
                    this.lastFinishedQuoteLoadReferenceId =
                        missingQuotedContent.id
                }
            }
        }).then(() => {
            if (!signal.aborted) this.loadMissingQuotedContentOfEntity()
        })
    }

    mergeLoadedContentEntities = (
        loadedContentEntitiesById: Record<string, ContentEntity>,
    ): void => {
        this.setState({
            loadedContentEntitiesById: {
                ...this.state.loadedContentEntitiesById,
                ...loadedContentEntitiesById,
            },
        })
        this.loadMissingQuotedContentOfEntity()
    }

    setPolledEntity = (polledEntity: SearchResultEntity | null): void => {
        if (Object.is(this.state.polledEntity, polledEntity)) {
            return
        }
        this.setState({ polledEntity })
        this.loadMissingQuotedContentOfEntity()
    }

    pollPdfIndexingStatus = async (params: {
        bgModules: ExtUIContextType['bgModules']
        contentId: string
        isCancelled: () => boolean
        addContentEntitiesToCache:
            | ((entities: ContentEntity[]) => void)
            | undefined
    }): Promise<void> => {
        try {
            const [updatedEntity] =
                await params.bgModules.pageInteractions.getContentEntities({
                    contentIds: [params.contentId],
                })
            if (params.isCancelled() || updatedEntity == null) {
                return
            }
            params.addContentEntitiesToCache?.([updatedEntity])
            this.setPolledEntity(updatedEntity as SearchResultEntity)
        } catch (error) {
            console.error('Failed to refresh PDF indexing status', error)
        }
    }

    createPublicImageLinkUrl = async (params: {
        bgModules: ExtUIContextType['bgModules'] | undefined
        contentId: string
        buildUrl: (publicToken: string) => string
    }): Promise<string | null> => {
        try {
            const ensureSharedLibraryEntryLink =
                params.bgModules?.search.ensureSharedLibraryEntryLink
            if (!ensureSharedLibraryEntryLink) {
                throw new Error('Image sharing is unavailable')
            }
            const link = await ensureSharedLibraryEntryLink({
                contentId: params.contentId,
                accessMode: 'public_link',
            })
            if (!link.publicToken) {
                throw new Error('Public image link token was not returned')
            }
            return params.buildUrl(link.publicToken)
        } catch (error) {
            console.error('Failed to create public image link', error)
            return null
        }
    }

    getCopyResultText = async (
        params: UniversalResultCardCopyContext,
    ): Promise<string | null> => {
        const {
            entity,
            services,
            bgModules,
            contentEntitiesById,
            referencesByContentEntityId,
            currentUserId,
        } = params
        if (services == null) {
            return null
        }
        if (entity.type === 'annotation') {
            return buildAnnotationCopyText({
                entity,
                runtimeConfig: services.runtimeConfig,
                contentEntitiesById,
                relatedContentIds: getContentEntityReferenceIds(
                    referencesByContentEntityId[entity.id]?.contentEntityIds,
                ),
                userId: currentUserId,
                getParentEntity: (id) =>
                    contentEntitiesById[id] as ContentEntity | undefined,
                getRelatedContentIds: (id) =>
                    getContentEntityReferenceIds(
                        referencesByContentEntityId[id]?.contentEntityIds,
                    ),
            })
        }
        if (entity.type === 'image') {
            return this.createPublicImageLinkUrl({
                bgModules,
                contentId: entity.id,
                buildUrl: (publicToken) =>
                    buildPublicImageReferenceUrl(
                        publicToken,
                        services.runtimeConfig,
                    ),
            })
        }
        return getEntityShareUrl({
            entity,
            runtimeConfig: services?.runtimeConfig,
            userId: currentUserId,
            getParentEntity: (id) =>
                contentEntitiesById[id] as ContentEntity | undefined,
            getRelatedContentIds: (id) =>
                getContentEntityReferenceIds(
                    referencesByContentEntityId[id]?.contentEntityIds,
                ),
        })
    }

    copyResult = async (
        params: UniversalResultCardCopyContext,
    ): Promise<boolean> => {
        const clipboardText = await this.getCopyResultText(params)
        if (!clipboardText) {
            return false
        }
        return this.copyResultText({
            clipboard: params.services?.clipboard,
            clipboardText,
        })
    }

    copyResultText = async (params: {
        clipboard: ClipboardServiceInterface | undefined
        clipboardText: string
    }): Promise<boolean> => {
        try {
            if (!params.clipboard) {
                throw new Error('Clipboard service is not configured')
            }
            await copyTextToClipboard(params.clipboard, params.clipboardText, {
                allowPermissionPrompt: true,
            })
            return true
        } catch (error) {
            console.error('Failed to copy result card', error)
            return false
        }
    }

    copyEmbeddedNoteLink = async (params: {
        entity: AnnotationEntity
        bgModules: ExtUIContextType['bgModules'] | undefined
        clipboard: ClipboardServiceInterface | undefined
    }): Promise<boolean> => {
        const { entity } = params
        let didCopy = false
        await this.executeTask('copyEmbeddedNoteLink', async () => {
            try {
                let key: string | undefined
                if (entity.private === true) {
                    const ensureSharedLibraryEntryLink =
                        params.bgModules?.search.ensureSharedLibraryEntryLink
                    if (!ensureSharedLibraryEntryLink) {
                        throw new Error('Note sharing is unavailable')
                    }
                    const link = await ensureSharedLibraryEntryLink({
                        contentId: entity.id,
                        accessMode: 'public_link',
                    })
                    key = link.publicToken
                }
                const url = new URL(
                    getMemexUrl(`/note/${encodeURIComponent(entity.id)}`),
                )
                if (key) {
                    url.searchParams.set('key', key)
                }
                if (!params.clipboard) {
                    throw new Error('Clipboard service is not configured')
                }
                await copyTextToClipboard(params.clipboard, url.toString(), {
                    allowPermissionPrompt: true,
                })
                didCopy = true
            } catch (error) {
                params.bgModules?.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'result-card:copy-note-link',
                        errorClass: 'yellow',
                    },
                })
                if (!this.signal.aborted) {
                    toastManager.add({
                        title: 'Could not copy note link',
                        type: 'error',
                    })
                }
                throw error
            }
        })
        return didCopy
    }

    getFallbackContentEntityResolver(
        globalLogic: ExtUIContextType['globalLogic'] | undefined,
    ): MemexContentEntityResolver | undefined {
        if (globalLogic == null) {
            return undefined
        }
        if (
            this.fallbackContentEntityResolver == null ||
            this.fallbackContentEntityResolver.globalLogic !== globalLogic
        ) {
            this.fallbackContentEntityResolver = {
                globalLogic,
                resolver: createContentEntityResolverFromState(
                    () => globalLogic.state,
                ),
            }
        }
        return this.fallbackContentEntityResolver.resolver
    }
}
