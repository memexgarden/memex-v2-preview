import type {
    SearchContentInput,
    SearchContentRawOutput,
    SearchIncludeNotesOption,
} from '@app/common/features/cloud-functions/services/types'
import {
    isPersistedContentEntityType,
    parsePersistedContentEntityTypes,
    type PersistedContentEntityType,
} from '@app/common/features/page-interactions/types'
import type { Database } from '@app/common/storage/database.types'
import type {
    ExecuteSharedSearchInput,
    GetSharedResourceInput,
    GetSharedSearchScopeInput,
    ResolveSharedInviteOutput,
    SharedResourceAccessMode,
    SharedResourceGrantRole,
    SharedLibraryEntryContentType,
    SharedResourceType,
    SharedSearchScopeDefinition,
    SharedSearchScopeRefinement,
} from '@app/common/features/sharing/types'
import { hashSecretToken } from '@app/common/utils/secret-token'
import type { FunctionHandlerDeps } from '~/functions/types'
import {
    DEFAULT_SHARED_LIBRARY_ENTRY_RESOURCE_TYPE,
    getEffectiveSharedResourceGrantRole,
    isPublicSharedResourceAccessMode,
} from '../../utils/sharing-access'

export {
    DEFAULT_SHARED_LIBRARY_ENTRY_RESOURCE_TYPE,
    getEffectiveSharedResourceGrantRole,
    isPublicSharedResourceAccessMode,
}

type SharedResourceRow = Database['public']['Tables']['shared_resources']['Row']

type SharedGrantRow =
    Database['public']['Tables']['shared_resource_grants']['Row']

type SharedLibraryEntryRow = {
    id: string
    content_id: string
    content_type: string
}

type PublicSharedInviteOutput = Extract<
    ResolveSharedInviteOutput,
    { kind: 'public_resource' }
>

export type PublicSharedAccessContext =
    | {
          mode: 'public_shared'
          sharedResourceId: string
          ownerUserId: string
          resourceType: 'search_scope'
          searchDefinition: SharedSearchScopeDefinition
      }
    | {
          mode: 'public_shared'
          sharedResourceId: string
          ownerUserId: string
          resourceType: 'library_entry'
          rootContentEntityId: string
          contentType: SharedLibraryEntryContentType
      }
    | {
          mode: 'public_shared'
          sharedResourceId: string
          ownerUserId: string
          resourceType: 'view'
          viewId: string
      }

const DEFAULT_LIMIT = 30
const MAX_LIMIT = 100

function normalizeStringArray(values?: string[]): string[] | undefined {
    if (!values?.length) {
        return undefined
    }

    const normalized = values
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value))

    return normalized.length ? [...new Set(normalized)] : undefined
}

function normalizePersistedContentTypeArray(
    values?: readonly unknown[],
): PersistedContentEntityType[] | undefined {
    if (!values?.length) {
        return undefined
    }

    const normalized = parsePersistedContentEntityTypes({
        values,
        fieldName: 'contentTypes',
    })

    return normalized.length ? normalized : undefined
}

export function normalizeInviteEmail(email: string): string {
    return email.trim().toLowerCase()
}

export function normalizeInviteEmails(emails?: string[]): string[] {
    if (!emails?.length) {
        return []
    }

    return [...new Set(emails.map(normalizeInviteEmail).filter(Boolean))]
}

function normalizeLimit(value?: number): number | undefined {
    if (!Number.isFinite(value)) {
        return undefined
    }

    const normalized = Math.trunc(value!)
    if (normalized <= 0) {
        return undefined
    }

    return Math.min(normalized, MAX_LIMIT)
}

function normalizeOffset(value?: number): number | undefined {
    if (!Number.isFinite(value)) {
        return undefined
    }

    const normalized = Math.trunc(value!)
    return normalized >= 0 ? normalized : undefined
}

function normalizeTimeRange(timeRange?: {
    start?: number
    end?: number
}): { start?: number; end?: number } | undefined {
    if (!timeRange) {
        return undefined
    }

    const start =
        typeof timeRange.start === 'number' && Number.isFinite(timeRange.start)
            ? timeRange.start
            : undefined
    const end =
        typeof timeRange.end === 'number' && Number.isFinite(timeRange.end)
            ? timeRange.end
            : undefined

    if (start == null && end == null) {
        return undefined
    }

    return { start, end }
}

export function normalizeSharedSearchDefinition(
    definition: SharedSearchScopeDefinition,
): SharedSearchScopeDefinition {
    const query = definition.query?.trim()

    return {
        query: query ? query : undefined,
        tag_ids: normalizeStringArray(definition.tag_ids),
        tagMatchStrategy: definition.tagMatchStrategy,
        contentTypes: normalizePersistedContentTypeArray(
            definition.contentTypes,
        ),
        timeRange: normalizeTimeRange(definition.timeRange),
        sortBy: definition.sortBy,
        limit: normalizeLimit(definition.limit),
        includeNotes: definition.includeNotes,
        includeFields: normalizeStringArray(definition.includeFields),
        excludeFields: normalizeStringArray(definition.excludeFields),
    }
}

function normalizeSharedSearchRefinement(
    refinement?: SharedSearchScopeRefinement,
): SharedSearchScopeRefinement | undefined {
    if (!refinement) {
        return undefined
    }

    return {
        tag_ids: normalizeStringArray(refinement.tag_ids),
        contentTypes: normalizePersistedContentTypeArray(
            refinement.contentTypes,
        ),
        timeRange: normalizeTimeRange(refinement.timeRange),
        sortBy: refinement.sortBy,
        limit: normalizeLimit(refinement.limit),
        offset: normalizeOffset(refinement.offset),
        includeNotes: refinement.includeNotes,
    }
}

function areAllValuesContained(params: {
    requested?: string[]
    allowed?: string[]
}): boolean {
    const { requested, allowed } = params
    if (!requested?.length || !allowed?.length) {
        return !requested?.length
    }

    const allowedSet = new Set(allowed)
    return requested.every((value) => allowedSet.has(value))
}

function resolveTimeRange(params: {
    base?: SharedSearchScopeDefinition['timeRange']
    refinement?: SharedSearchScopeRefinement['timeRange']
}): SharedSearchScopeDefinition['timeRange'] {
    const { base, refinement } = params
    if (!base) {
        return refinement
    }
    if (!refinement) {
        return base
    }

    if (
        (base.start != null &&
            refinement.start != null &&
            refinement.start < base.start) ||
        (base.end != null &&
            refinement.end != null &&
            refinement.end > base.end)
    ) {
        throw new Error('Refinement time range cannot widen the shared scope')
    }

    if (base.start != null && refinement.start == null) {
        throw new Error('Refinement time range cannot remove the shared start')
    }
    if (base.end != null && refinement.end == null) {
        throw new Error('Refinement time range cannot remove the shared end')
    }

    return refinement
}

function resolveTagFilters(params: {
    base: SharedSearchScopeDefinition
    refinement?: SharedSearchScopeRefinement
}): Pick<SearchContentInput, 'tag_ids' | 'tagMatchStrategy'> {
    const baseTagIds = params.base.tag_ids
    const refinementTagIds = params.refinement?.tag_ids

    if (!baseTagIds?.length) {
        return {
            tag_ids: refinementTagIds,
            tagMatchStrategy: refinementTagIds?.length ? 'AND' : undefined,
        }
    }

    if (!refinementTagIds?.length) {
        return {
            tag_ids: baseTagIds,
            tagMatchStrategy: params.base.tagMatchStrategy ?? 'AND',
        }
    }

    if ((params.base.tagMatchStrategy ?? 'AND') === 'OR') {
        if (
            !areAllValuesContained({
                requested: refinementTagIds,
                allowed: baseTagIds,
            })
        ) {
            throw new Error(
                'Refinement tags must stay within the shared OR tag scope',
            )
        }

        return {
            tag_ids: refinementTagIds,
            tagMatchStrategy: 'OR',
        }
    }

    if (
        !areAllValuesContained({
            requested: baseTagIds,
            allowed: refinementTagIds,
        })
    ) {
        throw new Error('Refinement tags cannot remove shared required tags')
    }

    return {
        tag_ids: [...new Set([...baseTagIds, ...refinementTagIds])],
        tagMatchStrategy: 'AND',
    }
}

function resolveContentTypes(params: {
    base?: PersistedContentEntityType[]
    refinement?: PersistedContentEntityType[]
}): PersistedContentEntityType[] | undefined {
    const { base, refinement } = params

    if (!base?.length) {
        return refinement
    }

    if (!refinement?.length) {
        return base
    }

    if (!areAllValuesContained({ requested: refinement, allowed: base })) {
        throw new Error(
            'Refinement content types cannot exceed the shared scope',
        )
    }

    return refinement
}

function excludePrivateNotes(
    includeNotes: SearchIncludeNotesOption | undefined,
): SearchIncludeNotesOption | undefined {
    if (!includeNotes) {
        return includeNotes
    }

    return {
        ...(includeNotes === true ? { personal: true } : includeNotes),
        excludePrivate: true,
    }
}

export function buildSharedSearchInput(params: {
    definition: SharedSearchScopeDefinition
    refinement?: SharedSearchScopeRefinement
}): SearchContentInput {
    const definition = normalizeSharedSearchDefinition(params.definition)
    const refinement = normalizeSharedSearchRefinement(params.refinement)

    if (definition.includeNotes !== true && refinement?.includeNotes === true) {
        throw new Error('Refinement cannot enable notes for this shared scope')
    }

    const limit =
        definition.limit != null && refinement?.limit != null
            ? Math.min(definition.limit, refinement.limit)
            : (refinement?.limit ?? definition.limit ?? DEFAULT_LIMIT)

    return {
        query: definition.query,
        tag_ids: resolveTagFilters({ base: definition, refinement }).tag_ids,
        tagMatchStrategy: resolveTagFilters({ base: definition, refinement })
            .tagMatchStrategy,
        contentTypes: resolveContentTypes({
            base: definition.contentTypes,
            refinement: refinement?.contentTypes,
        }),
        timeRange: resolveTimeRange({
            base: definition.timeRange,
            refinement: refinement?.timeRange,
        }),
        sortBy: refinement?.sortBy ?? definition.sortBy,
        limit,
        offset: refinement?.offset ?? 0,
        includeNotes: excludePrivateNotes(
            refinement?.includeNotes ?? definition.includeNotes,
        ),
        includeFields: definition.includeFields,
        excludeFields: definition.excludeFields,
    }
}

async function loadActiveGrant(params: {
    deps: FunctionHandlerDeps
    sharedResourceId: string
    granteeUserId: string
}): Promise<SharedGrantRow | null> {
    return params.deps.storage.sharing.getActiveGrant({
        sharedResourceId: params.sharedResourceId,
        granteeUserId: params.granteeUserId,
    })
}

function assertSupportedSharedResource(
    sharedResource: SharedResourceRow,
): asserts sharedResource is SharedResourceRow & {
    resource_type: SharedResourceType
    access_mode: SharedResourceAccessMode
} {
    if (
        sharedResource.resource_type !== 'search_scope' &&
        sharedResource.resource_type !== 'library_entry' &&
        sharedResource.resource_type !== 'view'
    ) {
        throw new Error('Unsupported shared resource type')
    }
    if (
        sharedResource.access_mode !== 'granted' &&
        sharedResource.access_mode !== 'public_link' &&
        sharedResource.access_mode !== 'public_link_contribute'
    ) {
        throw new Error('Unsupported shared resource access mode')
    }
}

function assertSharedSearchResource(
    sharedResource: SharedResourceRow,
): asserts sharedResource is SharedResourceRow & {
    resource_type: 'search_scope'
    access_mode: SharedResourceAccessMode
    metadata: SharedSearchScopeDefinition
} {
    if (sharedResource.resource_type !== 'search_scope') {
        throw new Error('Unsupported shared resource type')
    }
}

function assertSharedLibraryEntryResource(
    sharedResource: SharedResourceRow,
): asserts sharedResource is SharedResourceRow & {
    resource_type: 'library_entry'
    access_mode: SharedResourceAccessMode
    resource_id: string
} {
    if (sharedResource.resource_type !== 'library_entry') {
        throw new Error('Unsupported shared resource type')
    }

    if (typeof sharedResource.resource_id !== 'string') {
        throw new Error('Shared library entry is missing its resource anchor')
    }
}

function assertSharedViewResource(
    sharedResource: SharedResourceRow,
): asserts sharedResource is SharedResourceRow & {
    resource_type: 'view'
    access_mode: SharedResourceAccessMode
    view_id: string
} {
    if (sharedResource.resource_type !== 'view') {
        throw new Error('Unsupported shared resource type')
    }

    if (typeof sharedResource.view_id !== 'string') {
        throw new Error('Shared view is missing its resource anchor')
    }
}

async function authorizeSharedResourceAccess(params: {
    deps: FunctionHandlerDeps
    sharedResource: SharedResourceRow
    token?: string
    allowPublicLibraryEntryRoute?: boolean
}): Promise<void> {
    const { deps, sharedResource, token } = params

    const requireActiveGrant = async (): Promise<void> => {
        if (!deps.userId) {
            throw new Error('Authentication required for this shared search')
        }
        if (deps.userId === sharedResource.owner_user_id) {
            return
        }

        const grant = await loadActiveGrant({
            deps,
            sharedResourceId: sharedResource.id,
            granteeUserId: deps.userId,
        })

        if (!grant) {
            throw new Error('Shared search access not granted')
        }

        return
    }

    if (sharedResource.access_mode === 'granted') {
        await requireActiveGrant()
        return
    }

    if (params.allowPublicLibraryEntryRoute) {
        await createMissingPublicSharedGrantForRequester({
            deps,
            sharedResource,
        })
        return
    }

    if (!token) {
        await requireActiveGrant()
        return
    }

    const tokenHash = await hashSecretToken(deps.services.crypto, token)
    if (
        !sharedResource.public_token_hash ||
        tokenHash !== sharedResource.public_token_hash
    ) {
        throw new Error('Invalid shared search token')
    }

    await createMissingPublicSharedGrantForRequester({
        deps,
        sharedResource,
    })
}

type PublicSharedResourceDeps = {
    storage: Pick<FunctionHandlerDeps['storage'], 'sharing'>
    services: Pick<FunctionHandlerDeps['services'], 'crypto'>
}

async function resolvePublicSharedResourceByToken(params: {
    publicToken: string
    deps: PublicSharedResourceDeps
}): Promise<
    SharedResourceRow & {
        resource_type: SharedResourceType
        access_mode: 'public_link' | 'public_link_contribute'
    }
> {
    const tokenHash = await hashSecretToken(
        params.deps.services.crypto,
        params.publicToken,
    )
    const sharedResource =
        await params.deps.storage.sharing.getSharedResourceByPublicTokenHash(
            tokenHash,
        )

    if (!sharedResource) {
        throw new Error('Invalid shared resource token')
    }

    assertSupportedSharedResource(sharedResource)
    if (
        sharedResource.access_mode !== 'public_link' &&
        sharedResource.access_mode !== 'public_link_contribute'
    ) {
        throw new Error('A valid public link token is required')
    }

    if (
        !sharedResource.public_token_hash ||
        sharedResource.public_token_hash !== tokenHash
    ) {
        throw new Error('Invalid shared resource token')
    }

    return sharedResource as SharedResourceRow & {
        resource_type: SharedResourceType
        access_mode: 'public_link' | 'public_link_contribute'
    }
}

async function createMissingPublicSharedGrantForRequester(params: {
    deps: Pick<PublicSharedResourceDeps, 'storage'> &
        Pick<FunctionHandlerDeps, 'userId'>
    sharedResource: SharedResourceRow
}): Promise<SharedGrantRow | null> {
    if (!params.deps.userId) {
        return null
    }

    const existingGrant =
        await params.deps.storage.sharing.getSharedResourceGrant({
            sharedResourceId: params.sharedResource.id,
            granteeUserId: params.deps.userId,
        })
    const isContributingView =
        params.sharedResource.resource_type === 'view' &&
        params.sharedResource.access_mode === 'public_link_contribute'
    if (
        existingGrant &&
        isContributingView &&
        existingGrant.role === 'viewer' &&
        existingGrant.revoked_at === null
    ) {
        await params.deps.storage.sharing.promoteActiveSharedResourceGrant({
            sharedResourceId: params.sharedResource.id,
            granteeUserId: params.deps.userId,
        })
        return params.deps.storage.sharing.getSharedResourceGrant({
            sharedResourceId: params.sharedResource.id,
            granteeUserId: params.deps.userId,
        })
    }
    if (existingGrant) {
        return existingGrant
    }

    const accessMode = params.sharedResource.access_mode
    if (
        accessMode !== 'public_link' &&
        accessMode !== 'public_link_contribute'
    ) {
        return null
    }

    await params.deps.storage.sharing.createSharedResourceGrantIfMissing({
        sharedResourceId: params.sharedResource.id,
        granteeUserId: params.deps.userId,
        role: isContributingView
            ? 'writer'
            : DEFAULT_SHARED_RESOURCE_GRANT_ROLE,
    })

    return params.deps.storage.sharing.getSharedResourceGrant({
        sharedResourceId: params.sharedResource.id,
        granteeUserId: params.deps.userId,
    })
}

export async function ensurePublicSharedGrantForToken(params: {
    publicToken?: string
    deps: FunctionHandlerDeps
}): Promise<SharedGrantRow | null> {
    const publicToken = params.publicToken?.trim()
    if (!publicToken) {
        throw new Error('A valid public link token is required')
    }

    const sharedResource = await resolvePublicSharedResourceByToken({
        deps: params.deps,
        publicToken,
    })

    return createMissingPublicSharedGrantForRequester({
        deps: params.deps,
        sharedResource,
    })
}

export async function resolvePublicSharedInvite(params: {
    publicToken: string
    deps: FunctionHandlerDeps
    createGrantForRequester?: boolean
}): Promise<PublicSharedInviteOutput | null> {
    const publicToken = params.publicToken.trim()
    if (!publicToken) {
        throw new Error('A valid public link token is required')
    }

    const tokenHash = await hashSecretToken(
        params.deps.services.crypto,
        publicToken,
    )
    const sharedResource =
        await params.deps.storage.sharing.getSharedResourceByPublicTokenHash(
            tokenHash,
        )

    if (!sharedResource) {
        return null
    }

    if (
        !sharedResource.public_token_hash ||
        sharedResource.public_token_hash !== tokenHash ||
        (sharedResource.access_mode !== 'public_link' &&
            sharedResource.access_mode !== 'public_link_contribute')
    ) {
        throw new Error('Invalid shared invite key')
    }
    const accessMode = sharedResource.access_mode as Extract<
        SharedResourceAccessMode,
        'public_link' | 'public_link_contribute'
    >

    if (params.createGrantForRequester) {
        await createMissingPublicSharedGrantForRequester({
            deps: params.deps,
            sharedResource,
        })
    }

    if (sharedResource.resource_type === 'search_scope') {
        return {
            kind: 'public_resource',
            resourceType: 'search_scope',
            sharedResourceId: sharedResource.id,
            accessMode,
        }
    }

    if (sharedResource.resource_type === 'view') {
        if (!sharedResource.view_id) {
            throw new Error('Shared view is missing its resource anchor')
        }

        return {
            kind: 'public_resource',
            resourceType: 'view',
            sharedResourceId: sharedResource.id,
            accessMode,
            viewId: sharedResource.view_id,
        }
    }

    if (sharedResource.resource_type !== 'library_entry') {
        throw new Error('Unsupported shared resource type')
    }

    if (!sharedResource.resource_id) {
        throw new Error('Shared library entry not found')
    }

    const contentEntity =
        await params.deps.storage.sharing.getShareableContentEntityById({
            ownerUserId: sharedResource.owner_user_id,
            contentEntityId: sharedResource.resource_id,
        })

    if (!contentEntity) {
        throw new Error('Shared library entry not found')
    }

    if (!isPersistedContentEntityType(contentEntity.content_type)) {
        throw new Error('Unsupported shared library entry content type')
    }

    const libraryEntryId =
        await params.deps.storage.sharing.getUserLibraryEntryIdForContentId({
            userId: sharedResource.owner_user_id,
            contentEntityId: contentEntity.id,
        })
    if (!libraryEntryId) {
        throw new Error('Shared library entry not found')
    }

    return {
        kind: 'public_resource',
        resourceType: 'library_entry',
        sharedResourceId: sharedResource.id,
        accessMode,
        libraryEntryId,
        contentId: contentEntity.id,
        contentType: contentEntity.content_type,
    }
}

export async function resolveSharedResourceAccess(params: {
    input: GetSharedResourceInput
    deps: FunctionHandlerDeps
}): Promise<{
    sharedResource: SharedResourceRow & {
        resource_type: SharedResourceType
        access_mode: SharedResourceAccessMode
    }
    ownerUserId: string
}> {
    let sharedResource: SharedResourceRow | null = null

    if (params.input.sharedResourceId) {
        sharedResource =
            await params.deps.storage.sharing.getSharedResourceById(
                params.input.sharedResourceId,
            )
    } else if (params.input.token) {
        const tokenHash = await hashSecretToken(
            params.deps.services.crypto,
            params.input.token,
        )
        sharedResource =
            await params.deps.storage.sharing.getSharedResourceByPublicTokenHash(
                tokenHash,
            )
    } else if (params.input.libraryEntryId) {
        sharedResource =
            await params.deps.storage.sharing.getPublicSharedLibraryEntryResourceByLibraryEntryId(
                params.input.libraryEntryId,
            )
    } else {
        throw new Error(
            'A shared resource identifier, library entry, or token is required',
        )
    }

    if (!sharedResource) {
        if (params.input.token && !params.input.sharedResourceId) {
            throw new Error('Invalid shared resource token')
        }
        throw new Error('Shared resource not found')
    }

    assertSupportedSharedResource(sharedResource)
    await authorizeSharedResourceAccess({
        deps: params.deps,
        sharedResource,
        token: params.input.token,
        allowPublicLibraryEntryRoute:
            params.input.libraryEntryId != null &&
            params.input.sharedResourceId == null &&
            params.input.token == null,
    })

    return {
        sharedResource,
        ownerUserId: sharedResource.owner_user_id,
    }
}

function normalizeSharedLibraryEntryContentType(
    contentType: string,
): SharedLibraryEntryContentType {
    if (isPersistedContentEntityType(contentType)) {
        return contentType
    }

    throw new Error('Unsupported shared library entry content type')
}

export async function resolvePublicSharedAccessContext(params: {
    publicToken?: string
    deps: PublicSharedResourceDeps & Pick<FunctionHandlerDeps, 'userId'>
}): Promise<PublicSharedAccessContext> {
    const publicToken = params.publicToken?.trim()
    if (!publicToken) {
        throw new Error('A valid public link token is required')
    }

    const sharedResource = await resolvePublicSharedResourceByToken({
        deps: params.deps,
        publicToken,
    })
    await createMissingPublicSharedGrantForRequester({
        deps: params.deps,
        sharedResource,
    })

    if (sharedResource.resource_type === 'search_scope') {
        assertSharedSearchResource(sharedResource)
        return {
            mode: 'public_shared',
            sharedResourceId: sharedResource.id,
            ownerUserId: sharedResource.owner_user_id,
            resourceType: 'search_scope',
            searchDefinition: sharedResource.metadata,
        }
    }

    if (sharedResource.resource_type === 'view') {
        assertSharedViewResource(sharedResource)
        return {
            mode: 'public_shared',
            sharedResourceId: sharedResource.id,
            ownerUserId: sharedResource.owner_user_id,
            resourceType: 'view',
            viewId: sharedResource.view_id,
        }
    }

    assertSharedLibraryEntryResource(sharedResource)
    const contentEntity =
        await params.deps.storage.sharing.getShareableContentEntityById({
            ownerUserId: sharedResource.owner_user_id,
            contentEntityId: sharedResource.resource_id,
        })

    if (!contentEntity) {
        throw new Error('Shared library entry not found')
    }

    return {
        mode: 'public_shared',
        sharedResourceId: sharedResource.id,
        ownerUserId: sharedResource.owner_user_id,
        resourceType: 'library_entry',
        rootContentEntityId: contentEntity.id,
        contentType: normalizeSharedLibraryEntryContentType(
            contentEntity.content_type,
        ),
    }
}

export async function resolveSharedSearchAccess(params: {
    input: ExecuteSharedSearchInput | GetSharedSearchScopeInput
    deps: FunctionHandlerDeps
}): Promise<{
    sharedResource: SharedResourceRow & {
        resource_type: 'search_scope'
        access_mode: SharedResourceAccessMode
        metadata: SharedSearchScopeDefinition
    }
    searchInput: SearchContentInput
    ownerUserId: string
}> {
    const { sharedResource, ownerUserId } = await resolveSharedResourceAccess({
        input: params.input,
        deps: params.deps,
    })
    assertSharedSearchResource(sharedResource)

    return {
        sharedResource,
        ownerUserId,
        searchInput: buildSharedSearchInput({
            definition: sharedResource.metadata,
            refinement:
                'refinement' in params.input
                    ? params.input.refinement
                    : undefined,
        }),
    }
}

export async function resolveSharedLibraryEntryAccess(params: {
    input: GetSharedResourceInput
    deps: FunctionHandlerDeps
}): Promise<{
    sharedResource: SharedResourceRow & {
        resource_type: 'library_entry'
        access_mode: SharedResourceAccessMode
        resource_id: string
    }
    ownerUserId: string
    ownerLibraryEntryId: string
    libraryEntry: SharedLibraryEntryRow
    contentType: SharedLibraryEntryContentType
}> {
    const { sharedResource, ownerUserId } = await resolveSharedResourceAccess({
        input: params.input,
        deps: params.deps,
    })
    assertSharedLibraryEntryResource(sharedResource)

    const contentEntity =
        await params.deps.storage.sharing.getShareableContentEntityById({
            ownerUserId,
            contentEntityId: sharedResource.resource_id,
        })

    if (!contentEntity) {
        throw new Error('Shared library entry not found')
    }

    const contentType = normalizeSharedLibraryEntryContentType(
        contentEntity.content_type,
    )
    const ownerLibraryEntryId =
        await params.deps.storage.sharing.getUserLibraryEntryIdForContentId({
            userId: ownerUserId,
            contentEntityId: contentEntity.id,
        })
    if (!ownerLibraryEntryId) {
        throw new Error('Shared library entry not found')
    }
    const libraryEntry: SharedLibraryEntryRow = {
        id: ownerLibraryEntryId,
        content_id: contentEntity.id,
        content_type: contentEntity.content_type,
    }

    return {
        sharedResource,
        ownerUserId,
        ownerLibraryEntryId,
        libraryEntry,
        contentType,
    }
}

export async function isContentIdWithinSharedLibraryEntryReadScope(params: {
    deps: Pick<PublicSharedResourceDeps, 'storage'>
    rootContentEntityId: string
    rootContentType: string
    requestedContentId: string
}): Promise<boolean> {
    if (params.requestedContentId === params.rootContentEntityId) {
        return true
    }

    if (params.rootContentType !== 'chatThread') {
        return false
    }

    const referenceContentIds =
        await params.deps.storage.sharing.getContentEntityReferenceContentIds({
            contentEntityId: params.rootContentEntityId,
        })

    return referenceContentIds.includes(params.requestedContentId)
}

export function isSearchContentOutput(
    value: unknown,
): value is SearchContentRawOutput {
    if (!value || typeof value !== 'object') {
        return false
    }

    return Array.isArray((value as SearchContentRawOutput).results)
}

export const DEFAULT_SHARED_RESOURCE_TYPE: SharedResourceType = 'search_scope'
export const DEFAULT_SHARED_RESOURCE_GRANT_ROLE: SharedResourceGrantRole =
    'viewer'
export const PUBLIC_SHARED_RESOURCE_CONTRIBUTE_GRANT_ROLE: SharedResourceGrantRole =
    'writer'
