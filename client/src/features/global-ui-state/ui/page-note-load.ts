import { Effect } from 'effect'
import {
    SHARING_VIEWS_FEATURE_FLAG_ID,
    createFeatureFlagAccessContext,
    isFeatureFlagEnabled,
    type FeatureFlagSettingsConfig,
} from '@app/common/features/feature-flags'
import type { ContentReferences } from '@app/common/features/page-interactions/types'

export function canReadSharedPageNotes(
    params: Parameters<typeof createFeatureFlagAccessContext>[0] & {
        config?: FeatureFlagSettingsConfig
    },
) {
    return isFeatureFlagEnabled({
        flagId: SHARING_VIEWS_FEATURE_FLAG_ID,
        config: params.config,
        context: createFeatureFlagAccessContext(params),
    })
}

export interface PageNoteLoad {
    skipPersonal: boolean
    includeShared: () => boolean
    isCurrent: () => boolean
    onPersonalLoaded: () => void
    onSharedLoaded: () => void
}

export interface PageNoteSources {
    ownReferences: ContentReferences
    sharedReferences: ContentReferences
}

export function loadPageNoteSourcesEffect(
    policy: PageNoteLoad | undefined,
    read: (
        scope: 'own' | 'shared',
    ) => Effect.Effect<ContentReferences, unknown>,
    mergeOwn: (references: ContentReferences) => void,
    mergeShared: (references: ContentReferences) => void,
): Effect.Effect<PageNoteSources | undefined, unknown> {
    return Effect.gen(function* () {
        const ownReferences: ContentReferences = policy?.skipPersonal
            ? { contentEntities: [], tagEntities: [] }
            : yield* read('own')
        if (policy && !policy.isCurrent()) return
        if (!policy?.skipPersonal) {
            mergeOwn(ownReferences)
            policy?.onPersonalLoaded()
        }
        const includeShared = !policy || policy.includeShared()
        const sharedReferences: ContentReferences = includeShared
            ? yield* read('shared')
            : { contentEntities: [], tagEntities: [] }
        if (policy && !policy.isCurrent()) return
        if (includeShared) {
            mergeShared(sharedReferences)
            policy?.onSharedLoaded()
        }
        return { ownReferences, sharedReferences }
    })
}

/** Promise facade for legacy Promise-based callers. */
export function loadPageNoteSources(
    policy: PageNoteLoad | undefined,
    read: (scope: 'own' | 'shared') => Promise<ContentReferences>,
    mergeOwn: (references: ContentReferences) => void,
    mergeShared: (references: ContentReferences) => void,
): Promise<PageNoteSources | undefined> {
    return Effect.runPromise(
        loadPageNoteSourcesEffect(
            policy,
            (scope) =>
                Effect.tryPromise({
                    try: () => read(scope),
                    catch: (error) => error,
                }),
            mergeOwn,
            mergeShared,
        ),
    )
}
export function combinePageNotes(
    ownReferences: ContentReferences,
    sharedReferences: ContentReferences,
): ContentReferences {
    return {
        contentEntities: [
            ...ownReferences.contentEntities,
            ...sharedReferences.contentEntities,
        ],
        tagEntities: [
            ...ownReferences.tagEntities,
            ...sharedReferences.tagEntities,
        ],
        userProfiles: [
            ...(ownReferences.userProfiles ?? []),
            ...(sharedReferences.userProfiles ?? []),
        ],
        sharedNoteSources: [
            ...(ownReferences.sharedNoteSources ?? []),
            ...(sharedReferences.sharedNoteSources ?? []),
        ],
    }
}
