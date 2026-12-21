import type {
    GetPdfViewerSourceInput,
    GetPdfViewerSourceOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { isPublicSharedResourceAccessMode } from '../../../utils/sharing-access'
import type { BackendStorageModules } from '../../../storage/types'

const PDF_SOURCE_SIGNED_URL_TTL_SECONDS = 10 * 60

type PdfViewerSourceOperation = {
    input: GetPdfViewerSourceInput
    userId: string | null
    resolvePublicSharedAccessContext: (
        publicToken: string,
    ) => ReturnType<
        FunctionHandlerDeps['sharingAccessWorkflow']['resolvePublicSharedAccessContext']
    >
    isContentIdWithinSharedLibraryEntryReadScope: (
        input: Omit<
            Parameters<
                FunctionHandlerDeps['sharingAccessWorkflow']['isContentIdWithinSharedLibraryEntryReadScope']
            >[0],
            'deps'
        >,
    ) => Promise<boolean>
    getPublicStorageUrl: (signedUrl: string) => string | null
}

async function resolvePdfViewerSourceReadContext(
    params: PdfViewerSourceOperation,
    sharing: BackendStorageModules['sharing'],
): Promise<{ contentId: string; userId: string }> {
    const contentId = params.input.contentId?.trim()
    if (!contentId) {
        throw new Error('contentId is required')
    }

    const sharedResourceId = params.input.sharedResourceId?.trim()
    const publicToken = params.input.publicToken?.trim()
    if (publicToken) {
        const sharedAccess =
            await params.resolvePublicSharedAccessContext(publicToken)
        if (sharedAccess.resourceType !== 'library_entry') {
            throw new Error('Public token is not valid for PDF source access')
        }
        if (
            sharedResourceId &&
            sharedResourceId !== sharedAccess.sharedResourceId
        ) {
            throw new Error('Requested content is outside the shared scope')
        }
        if (
            !(await params.isContentIdWithinSharedLibraryEntryReadScope({
                rootContentEntityId: sharedAccess.rootContentEntityId,
                rootContentType: sharedAccess.contentType,
                requestedContentId: contentId,
            }))
        ) {
            throw new Error('Requested content is outside the shared scope')
        }

        return {
            contentId,
            userId: sharedAccess.ownerUserId,
        }
    }

    if (sharedResourceId) {
        const sharedResource =
            await sharing.getSharedResourceById(sharedResourceId)
        if (
            !sharedResource ||
            sharedResource.resource_type !== 'library_entry' ||
            typeof sharedResource.resource_id !== 'string'
        ) {
            throw new Error('Shared library entry not found')
        }

        const isOwner = sharedResource.owner_user_id === params.userId
        const activeGrant =
            !params.userId || isOwner
                ? null
                : await sharing.getActiveGrant({
                      sharedResourceId,
                      granteeUserId: params.userId,
                  })
        if (
            !isOwner &&
            !activeGrant &&
            !isPublicSharedResourceAccessMode(sharedResource.access_mode)
        ) {
            throw new Error('Shared library entry not found')
        }
        const contentEntity = await sharing.getShareableContentEntityById({
            ownerUserId: sharedResource.owner_user_id,
            contentEntityId: sharedResource.resource_id,
        })
        if (
            !contentEntity ||
            !(await params.isContentIdWithinSharedLibraryEntryReadScope({
                rootContentEntityId: contentEntity.id,
                rootContentType: contentEntity.content_type,
                requestedContentId: contentId,
            }))
        ) {
            throw new Error('Requested content is outside the shared scope')
        }

        return {
            contentId,
            userId: sharedResource.owner_user_id,
        }
    }

    if (!params.userId) {
        throw new Error('User ID is required')
    }

    return {
        contentId,
        userId: params.userId,
    }
}

export class GetPdfViewerSourceLogic {
    constructor(
        private readonly deps: {
            storage: Pick<
                BackendStorageModules,
                'pageInteractions' | 'pageInteractionObjects' | 'sharing'
            >
            sourceStorageBucket: string
        },
    ) {}

    async execute(
        params: PdfViewerSourceOperation,
    ): Promise<GetPdfViewerSourceOutput> {
        const readContext = await resolvePdfViewerSourceReadContext(
            params,
            this.deps.storage.sharing,
        )

        const [entity] =
            await this.deps.storage.pageInteractions.getContentEntitiesByIds(
                [readContext.contentId],
                { user_id: readContext.userId },
            )

        if (!entity || entity.type !== 'pdf') {
            return { sourceUrl: null }
        }

        const resolvedContentEntityId = entity.id

        const latestSourceStoragePath =
            await this.deps.storage.pageInteractions.getLatestPdfIngestionSourcePath(
                resolvedContentEntityId,
            )

        const storagePath =
            latestSourceStoragePath ??
            `${resolvedContentEntityId}/${resolvedContentEntityId}.pdf`
        const signedUrl =
            await this.deps.storage.pageInteractionObjects.createSignedUrl({
                bucket: this.deps.sourceStorageBucket,
                path: storagePath.trim(),
                expiresIn: PDF_SOURCE_SIGNED_URL_TTL_SECONDS,
            })
        if (!signedUrl) {
            return { sourceUrl: null }
        }

        return { sourceUrl: params.getPublicStorageUrl(signedUrl) }
    }
}
