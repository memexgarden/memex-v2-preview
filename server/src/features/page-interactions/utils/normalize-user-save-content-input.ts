import type {
    SaveContentInput,
    SaveContentItemInput,
    SaveContentUrlInput,
} from './save-content-entity-shared'

const URL_CLASSIFIED_CONTENT_TYPES = new Set([
    'web',
    'substack',
    'youtube',
    'youtubeShorts',
    'youtubeChannel',
    'twitter',
    'twitterProfile',
    'instagram',
    'instagramProfile',
    'linkedin',
    'linkedinProfile',
    'linkedinCompany',
    'tiktok',
    'rumble',
    'rumbleChannel',
    'facebook',
    'reddit',
    'subreddit',
    'chatgpt',
    'claude',
])

function isRecord(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

function copyDefinedProperty<Key extends keyof SaveContentUrlInput>(params: {
    from: SaveContentItemInput
    to: SaveContentUrlInput
    key: Key
}): void {
    const value = (params.from as Partial<SaveContentUrlInput>)[params.key]
    if (value !== undefined) {
        params.to[params.key] = value
    }
}

function withoutAssetId(value: unknown): unknown {
    if (!isRecord(value)) {
        return value
    }

    const { asset_id: _assetId, ...rest } = value
    return rest
}

/**
 * Asset IDs name privileged Storage objects, so only the server may choose them.
 * Client-scraped `media` itself stays: hydrated saves depend on it.
 */
function withoutProviderAssetIds<Entity>(entity: Entity): Entity {
    const data = entity as Record<string, unknown>
    if (
        typeof data.type !== 'string' ||
        !URL_CLASSIFIED_CONTENT_TYPES.has(data.type) ||
        !Array.isArray(data.media)
    ) {
        return entity
    }

    return {
        ...data,
        media: data.media.map((entry) => {
            const media = withoutAssetId(entry)
            if (!isRecord(media)) {
                return media
            }

            return {
                ...media,
                ...('thumbnail' in media
                    ? { thumbnail: withoutAssetId(media.thumbnail) }
                    : {}),
                ...('audio_file' in media
                    ? { audio_file: withoutAssetId(media.audio_file) }
                    : {}),
            }
        }),
    } as Entity
}

export function normalizeUserSaveContentInput(
    payload: SaveContentItemInput,
): SaveContentItemInput {
    const data = payload.data as Record<string, unknown>
    const url = data.url
    const explicitType = data.type
    if (
        typeof url !== 'string' ||
        !url.trim() ||
        typeof explicitType !== 'string' ||
        !URL_CLASSIFIED_CONTENT_TYPES.has(explicitType)
    ) {
        const { unsavedReferences } = payload as SaveContentInput
        return {
            ...payload,
            data: withoutProviderAssetIds(payload.data),
            ...(unsavedReferences
                ? {
                      unsavedReferences: unsavedReferences.map((reference) =>
                          reference.entity == null
                              ? reference
                              : {
                                    ...reference,
                                    entity: withoutProviderAssetIds(
                                        reference.entity,
                                    ),
                                },
                      ),
                  }
                : {}),
        } as SaveContentItemInput
    }

    const normalizedData: SaveContentUrlInput['data'] = { url }
    if (typeof data.title === 'string') {
        normalizedData.title = data.title
    }
    if (typeof data.description === 'string') {
        normalizedData.description = data.description
    }
    if (typeof data.image_url === 'string') {
        normalizedData.image_url = data.image_url
    }
    if (typeof data.html === 'string') {
        normalizedData.html = data.html
    }
    if (typeof data.created_at === 'number') {
        normalizedData.created_at = data.created_at
    }
    if (typeof data.updated_at === 'number') {
        normalizedData.updated_at = data.updated_at
    }
    if (isRecord(data.migration_source)) {
        const { project_id, collection, source_id } = data.migration_source
        if (
            typeof project_id === 'string' &&
            typeof collection === 'string' &&
            typeof source_id === 'string'
        ) {
            normalizedData.migration_source = {
                project_id,
                collection,
                source_id,
            }
        }
    }

    const normalized: SaveContentUrlInput = { data: normalizedData }
    const copiedKeys = [
        'publicToken',
        'sharedResourceId',
        'tags',
        'tag_ids',
        'includeHtml',
        'skipBilling',
        'waitForFetch',
        'waitForEnrichment',
        'waitForRequiredMediaEnrichment',
        'waitForIndexing',
        'provider',
        'responseMode',
    ] as const
    for (const key of copiedKeys) {
        copyDefinedProperty({ from: payload, to: normalized, key })
    }

    return normalized
}

export function withoutBillingExemption<
    Input extends { skipBilling?: boolean },
>(input: Input): Input {
    if (input.skipBilling === undefined) {
        return input
    }

    const { skipBilling: _skipBilling, ...rest } = input
    return rest as Input
}

export function withoutServiceOnlySaveData<Input extends SaveContentItemInput>(
    input: Input,
): Input {
    if (!('prefetchedXPost' in input) && !('prefetchedXProfile' in input)) {
        return input
    }

    const {
        prefetchedXPost: _prefetchedXPost,
        prefetchedXProfile: _prefetchedXProfile,
        ...rest
    } = input as SaveContentInput
    return rest as Input
}
