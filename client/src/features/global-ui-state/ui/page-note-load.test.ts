import { Effect } from 'effect'
import { expect, it } from 'vitest'
import { normalizeFeatureFlagSettingsConfig } from '@app/common/features/feature-flags'
import type {
    AnnotationEntity,
    ContentReferences,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import { LatestRequest } from '@/features/core/logic/latest-request'
import {
    canReadSharedPageNotes,
    combinePageNotes,
    loadPageNoteSourcesEffect,
} from './page-note-load'

// Notes and tags of the landing demo library (public sample data), as
// server/database/seed/landing-demo-web-highlights.sql and
// landing-demo-library-structure.sql save them. The seed stores the time it
// ran, which the load passes through unread.
const SEEDED_AT = 0
const demoNote = (
    id: string,
    selectorId: string,
    note: string,
): AnnotationEntity => ({
    id,
    type: 'annotation',
    text: note,
    created_at: SEEDED_AT,
    updated_at: SEEDED_AT,
    content: {
        type: 'doc',
        content: [
            { type: 'memex-reference', attrs: { contentId: selectorId } },
            { type: 'paragraph', content: [{ type: 'text', text: note }] },
        ],
    },
})

const OWN_NOTE = demoNote(
    'ccdc7dbc-91ae-5759-b125-8712749cdd7a',
    '8e45a922-97cb-558b-9bf4-c576aaaca523',
    'Look for other ways writers turn an abstract problem into a character.',
)

const SHARED_NOTE = demoNote(
    'fcad971e-553c-5d3c-99a9-183ad987aa18',
    'd65579e8-135c-59be-b868-90332372ed97',
    'Who would have to move first, and what would it cost them?',
)

const OWN_TAG: TagEntity = {
    id: '22222222-2222-4222-8222-222222222203',
    name: 'health',
    created_at: SEEDED_AT,
    updated_at: SEEDED_AT,
}

const SHARED_TAG: TagEntity = {
    id: '22222222-2222-4222-8222-222222222204',
    name: 'marketing',
    created_at: SEEDED_AT,
    updated_at: SEEDED_AT,
}

const OWN_REFERENCES: ContentReferences = {
    contentEntities: [OWN_NOTE],
    tagEntities: [OWN_TAG],
}

const SHARED_REFERENCES: ContentReferences = {
    contentEntities: [SHARED_NOTE],
    tagEntities: [SHARED_TAG],
    sharedNoteSources: [
        {
            sharedResourceId: 'shared-resource-1',
            ownerUserId: 'user-other',
            currentUserRole: 'viewer',
            currentUserGrantCreatedAt: '2026-01-01T00:00:00.000Z',
            participants: [{ userId: 'user-other', role: 'owner' }],
        },
    ],
}

async function runPageNoteLoad(options: {
    sharingViews?: boolean
    betaChannel?: boolean
    skipPersonal?: boolean
    navigateDuring?: 'own' | 'shared'
}) {
    const requests = new LatestRequest(new AbortController().signal)
    const page = requests.start()
    let merged: ContentReferences = { contentEntities: [], tagEntities: [] }
    let visibleWhenSharedStarts: string[] | undefined
    let personalPaintIds: string[] | undefined
    let sharedPaintIds: string[] | undefined
    const scopesRead: ('own' | 'shared')[] = []

    const sources = await Effect.runPromise(
        loadPageNoteSourcesEffect(
            {
                skipPersonal: options.skipPersonal === true,
                isCurrent: () => !page.aborted,
                includeShared: () =>
                    canReadSharedPageNotes({
                        config: normalizeFeatureFlagSettingsConfig(options),
                        user: { betaChannel: options.betaChannel },
                        runtimeConfig: { isEmulator: false },
                    }),
                onPersonalLoaded: () => {
                    personalPaintIds = merged.contentEntities.map((e) => e.id)
                },
                onSharedLoaded: () => {
                    sharedPaintIds = merged.contentEntities.map((e) => e.id)
                },
            },
            (scope) =>
                Effect.sync(() => {
                    scopesRead.push(scope)
                    if (scope === 'shared') {
                        visibleWhenSharedStarts = merged.contentEntities.map(
                            (e) => e.id,
                        )
                    }
                    if (scope === options.navigateDuring) requests.start()
                    return scope === 'own' ? OWN_REFERENCES : SHARED_REFERENCES
                }),
            (references) => {
                merged = combinePageNotes(merged, references)
            },
            (references) => {
                merged = combinePageNotes(merged, references)
            },
        ),
    )

    return {
        sources,
        combined: sources
            ? combinePageNotes(sources.ownReferences, sources.sharedReferences)
            : undefined,
        merged,
        visibleWhenSharedStarts,
        personalPaintIds,
        sharedPaintIds,
        scopesRead,
    }
}

it('does no detail reads for a zero count with sharing off', async () => {
    const result = await runPageNoteLoad({ skipPersonal: true })
    expect(result.scopesRead).toEqual([])
    expect(result.merged.contentEntities).toEqual([])
    expect(result.combined).toEqual({
        contentEntities: [],
        tagEntities: [],
        userProfiles: [],
        sharedNoteSources: [],
    })
    expect(result.personalPaintIds).toBeUndefined()
    expect(result.sharedPaintIds).toBeUndefined()
})

it('requires both access and opt-in for the shared read', async () => {
    for (const options of [{ betaChannel: true }, { sharingViews: true }]) {
        const result = await runPageNoteLoad(options)
        expect(result.scopesRead).toEqual(['own'])
        expect(result.merged.contentEntities).toEqual([OWN_NOTE])
        expect(result.merged.tagEntities).toEqual([OWN_TAG])
        expect(result.merged.sharedNoteSources).toEqual([])
        expect(result.combined).toEqual(result.merged)
        expect(result.personalPaintIds).toEqual([OWN_NOTE.id])
        expect(result.sharedPaintIds).toBeUndefined()
    }
})

it('publishes the personal result before starting the social read', async () => {
    const result = await runPageNoteLoad({
        betaChannel: true,
        sharingViews: true,
    })
    expect(result.visibleWhenSharedStarts).toEqual([OWN_NOTE.id])
    expect(result.personalPaintIds).toEqual([OWN_NOTE.id])
    expect(result.sharedPaintIds).toEqual([OWN_NOTE.id, SHARED_NOTE.id])
    expect(result.merged.contentEntities).toEqual([OWN_NOTE, SHARED_NOTE])
    expect(result.merged.tagEntities).toEqual([OWN_TAG, SHARED_TAG])
    expect(result.merged.sharedNoteSources).toEqual(
        SHARED_REFERENCES.sharedNoteSources,
    )
    expect(result.combined).toEqual(result.merged)
})

it('discards late results at both stages of navigation', async () => {
    const enabled = { betaChannel: true, sharingViews: true }

    const abortedDuringOwn = await runPageNoteLoad({
        ...enabled,
        navigateDuring: 'own',
    })
    expect(abortedDuringOwn.sources).toBeUndefined()
    expect(abortedDuringOwn.scopesRead).toEqual(['own'])
    expect(abortedDuringOwn.merged.contentEntities).toEqual([])
    expect(abortedDuringOwn.personalPaintIds).toBeUndefined()
    expect(abortedDuringOwn.sharedPaintIds).toBeUndefined()

    const abortedDuringShared = await runPageNoteLoad({
        ...enabled,
        navigateDuring: 'shared',
    })
    expect(abortedDuringShared.sources).toBeUndefined()
    expect(abortedDuringShared.scopesRead).toEqual(['own', 'shared'])
    expect(abortedDuringShared.merged.contentEntities).toEqual([OWN_NOTE])
    expect(abortedDuringShared.personalPaintIds).toEqual([OWN_NOTE.id])
    expect(abortedDuringShared.sharedPaintIds).toBeUndefined()
})
