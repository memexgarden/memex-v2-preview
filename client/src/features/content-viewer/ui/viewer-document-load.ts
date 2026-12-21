import { resolveViewerBackend } from '../registry'
import {
    destroyDocumentIfPossible,
    ensureViewerAuthSession,
    getCanonicalViewerContentEntityId,
    getContentViewerStorage,
    setCurrentPdfUnsavedReferenceForViewer,
    shouldReplaceViewerUrlWithContentId,
} from './page-document-helpers'
import type { ContentViewerPageLogic } from './content-viewer-page-logic'
import type { ContentViewerPageInputs } from './page-model'

/** The members of the viewer page Logic that loading a document drives. */
export type ViewerDocumentLoadViewer = Pick<
    ContentViewerPageLogic,
    | 'setLoadState'
    | 'setLoadError'
    | 'setFileRequest'
    | 'setBackendContentEntity'
    | 'setResolution'
    | 'setDocumentRenderCycle'
    | 'setViewerNotesSharedResourceId'
    | 'globalLogicRef'
    | 'bgModulesRef'
    | 'eventsRef'
    | 'viewerAuthSessionPromiseRef'
    | 'rememberViewerAuthSession'
    | 'rememberLoadedDocument'
>

/**
 * Resolves the viewer's backend and document for the current inputs, loads its
 * notes and records the result on the viewer. The inputs and the selected
 * local file are the values when the load started.
 */
export async function loadViewerDocument(
    params: {
        viewer: ViewerDocumentLoadViewer
        inputs: ContentViewerPageInputs
        selectedLocalFile: File | null
        startSharedReaderInviteClaim: (token: string) => Promise<boolean> | null
    },
    loadSignal: AbortSignal,
): Promise<void> {
    const {
        contentId,
        demoId,
        url,
        viewerPublicToken,
        viewerPublicNoteId,
        viewerSharedResourceId,
        context,
        searchParams,
        setSearchParams,
        onSavedContentEntityId,
    } = params.inputs
    const { selectedLocalFile } = params
    const startSharedReaderInviteClaim = (token: string) =>
        params.startSharedReaderInviteClaim(token)
    const resolveViewerNotesSharedResourceId = async (): Promise<
        string | undefined
    > => {
        params.viewer.setViewerNotesSharedResourceId(
            viewerSharedResourceId ?? null,
        )
        return viewerSharedResourceId
    }
    const {
        setLoadState,
        setLoadError,
        setFileRequest,
        setBackendContentEntity,
        setResolution,
        setDocumentRenderCycle,
        setViewerNotesSharedResourceId,
        globalLogicRef,
        bgModulesRef,
        eventsRef,
        viewerAuthSessionPromiseRef,
    } = params.viewer
    setLoadState('running')
    setLoadError(null)
    setFileRequest(null)
    setBackendContentEntity(null)
    setResolution(null)
    setDocumentRenderCycle(0)
    setCurrentPdfUnsavedReferenceForViewer({
        globalLogic: globalLogicRef.current,
        pageInteractions: bgModulesRef.current.pageInteractions,
        resolvedDocument: null,
    })
    globalLogicRef.current.setViewerStorageReady(false)

    try {
        const sharedInviteClaimPromise = viewerPublicToken
            ? startSharedReaderInviteClaim(viewerPublicToken)
            : null
        let viewerUser: { id: string } | null = null

        if (!viewerPublicToken && !viewerPublicNoteId) {
            if (!viewerAuthSessionPromiseRef.current) {
                const authSessionPromise = ensureViewerAuthSession(
                    bgModulesRef.current,
                ).catch((error) => {
                    if (
                        viewerAuthSessionPromiseRef.current ===
                        authSessionPromise
                    ) {
                        params.viewer.rememberViewerAuthSession(null)
                    }
                    throw error
                })
                params.viewer.rememberViewerAuthSession(authSessionPromise)
            }
            viewerUser = await viewerAuthSessionPromiseRef.current
            if (loadSignal.aborted) {
                return
            }
        }

        const backendResolution = await resolveViewerBackend({
            contentId,
            demoId,
            url,
            publicNoteId: viewerPublicNoteId,
            publicToken: viewerPublicToken,
            sharedResourceId: viewerSharedResourceId,
            runtimeConfig: context.services.runtimeConfig,
            bgModules: bgModulesRef.current,
        })
        if (loadSignal.aborted) {
            return
        }

        setBackendContentEntity(backendResolution.contentEntity ?? null)

        const loadViewerNotes = async (
            currentContentEntityId: string,
            force?: boolean,
        ) => {
            const resolvedSharedResourceId =
                await resolveViewerNotesSharedResourceId()
            if (loadSignal.aborted) {
                return
            }
            const publicTokenForNotes =
                viewerPublicToken ??
                (resolvedSharedResourceId ? null : undefined)
            const references = resolvedSharedResourceId
                ? await globalLogicRef.current.loadNotesForContentId(
                      currentContentEntityId,
                      force,
                      publicTokenForNotes,
                      resolvedSharedResourceId,
                      viewerPublicNoteId,
                  )
                : await globalLogicRef.current.loadNotesForContentId(
                      currentContentEntityId,
                      force,
                      publicTokenForNotes,
                      undefined,
                      viewerPublicNoteId,
                  )
            const sharedResourceId =
                references?.sharedNoteSources?.[0]?.sharedResourceId
            if (!loadSignal.aborted) {
                setViewerNotesSharedResourceId(sharedResourceId ?? null)
            }
            return references
        }

        const scheduleViewerNotesLoad = (
            currentContentEntityId: string,
            force?: boolean,
        ) => {
            void loadViewerNotes(currentContentEntityId, force)
                .then(() => {
                    if (!loadSignal.aborted) {
                        eventsRef.current.emitDetached({
                            type: 'rerenderHighlights',
                        })
                    }
                })
                .catch((error) => {
                    context.services.logger.error(
                        'Error loading viewer notes',
                        { error },
                    )
                })
        }

        const scheduleInviteClaimNotesRefresh = (
            currentContentEntityId: string,
        ) => {
            if (!viewerPublicToken || !sharedInviteClaimPromise) {
                return
            }

            void sharedInviteClaimPromise.then((claimed) => {
                if (!claimed || loadSignal.aborted) {
                    return
                }

                scheduleViewerNotesLoad(currentContentEntityId, true)
            })
        }

        if (backendResolution.contentEntity?.type === 'pdf') {
            const currentContentEntityId = getCanonicalViewerContentEntityId(
                backendResolution.contentEntity,
            )
            globalLogicRef.current.addContentEntitiesToCache([
                backendResolution.contentEntity,
            ])
            globalLogicRef.current.activateViewerContent(
                currentContentEntityId,
                { publicToken: viewerPublicToken ?? undefined },
            )
            scheduleViewerNotesLoad(currentContentEntityId)
        }
        const documentResolveParams = {
            contentId,
            demoId,
            url,
            contentEntity: backendResolution.contentEntity,
            localFile: selectedLocalFile,
            publicToken: viewerPublicToken,
            sharedResourceId: viewerSharedResourceId,
            userId: viewerUser?.id,
            runtimeConfig: context.services.runtimeConfig,
            bgModules: bgModulesRef.current,
            services: {
                pdfSource: context.services.pdfSource,
            },
            storage: getContentViewerStorage(context),
        }
        const documentResolution =
            await backendResolution.backend.resolveDocument(
                documentResolveParams,
            )

        if (loadSignal.aborted) {
            if (documentResolution.status !== 'requires-user-file') {
                destroyDocumentIfPossible(
                    documentResolution.resolvedDocument.document,
                )
            }
            return
        }

        if (documentResolution.status === 'requires-user-file') {
            params.viewer.rememberLoadedDocument(null)
            setCurrentPdfUnsavedReferenceForViewer({
                globalLogic: globalLogicRef.current,
                pageInteractions: bgModulesRef.current.pageInteractions,
                resolvedDocument: null,
            })
            setResolution(null)
            setLoadState('error')
            setFileRequest(documentResolution.fileRequest)
            setLoadError(documentResolution.fileRequest.message)
            globalLogicRef.current.setViewerStorageReady(false)
            return
        }

        const { resolvedDocument } = documentResolution

        params.viewer.rememberLoadedDocument({
            entityId: resolvedDocument.entity.id,
            sourceUrl: resolvedDocument.sourceUrl,
        })
        setCurrentPdfUnsavedReferenceForViewer({
            globalLogic: globalLogicRef.current,
            pageInteractions: bgModulesRef.current.pageInteractions,
            resolvedDocument,
        })

        globalLogicRef.current.addContentEntitiesToCache([
            resolvedDocument.entity,
        ])
        const currentContentEntityId = getCanonicalViewerContentEntityId(
            resolvedDocument.entity,
        )
        globalLogicRef.current.activateViewerContent(currentContentEntityId, {
            publicToken: viewerPublicToken ?? undefined,
            readyForStorageOps: true,
        })
        scheduleViewerNotesLoad(currentContentEntityId)
        scheduleInviteClaimNotesRefresh(currentContentEntityId)

        setResolution({
            backend: backendResolution.backend,
            resolvedDocument,
        })
        setLoadState('success')

        if (
            !viewerPublicToken &&
            shouldReplaceViewerUrlWithContentId({
                contentId,
                url,
                entity: resolvedDocument.entity,
            })
        ) {
            const nextContentId = getCanonicalViewerContentEntityId(
                resolvedDocument.entity,
            )
            if (onSavedContentEntityId) {
                onSavedContentEntityId(nextContentId)
                return
            }

            const nextParams = new URLSearchParams(searchParams)
            nextParams.set('contentId', nextContentId)
            nextParams.delete('url')
            setSearchParams(nextParams, { replace: true })
        }
    } catch (error) {
        if (loadSignal.aborted) {
            return
        }

        params.viewer.rememberLoadedDocument(null)
        setResolution(null)
        setLoadState('error')
        setLoadError(error instanceof Error ? error.message : String(error))
        globalLogicRef.current.setViewerStorageReady(false)
        context.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'content-viewer:load-document',
                errorClass: 'red',
            },
        })
    }
}
