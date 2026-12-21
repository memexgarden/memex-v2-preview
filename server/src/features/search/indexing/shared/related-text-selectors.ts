import type { FunctionHandlerDeps } from '../../../../functions/types'
import { type SelectorType } from '@app/common/features/page-interactions/types'
import {
    extractExplicitSearchableSelectorContent,
    normalizeSelectorType,
    resolveSearchableSelectorContent,
} from './selector-searchable-content'
import { fetchWithInFilter } from './in-filter'

type RelatedTextSelector = {
    contentEntityId: string
    text: string
}

const DEFAULT_SELECTOR_TYPES: SelectorType[] = [
    'text_selector',
    'image_description',
]

export function extractRelatedSelectorText(params: {
    metadata: Record<string, unknown>
    allowedSelectorTypes?: SelectorType[]
}): string | null {
    const selectorType = normalizeSelectorType(params.metadata.selector_type)

    if (
        !selectorType ||
        !(params.allowedSelectorTypes ?? DEFAULT_SELECTOR_TYPES).includes(
            selectorType,
        )
    ) {
        return null
    }

    return (
        extractExplicitSearchableSelectorContent(params.metadata)?.text ?? null
    )
}

type SelectorRow = {
    id: string
    metadata: Record<string, unknown>
}

async function loadSelectorRows(params: {
    deps: FunctionHandlerDeps
    selectorIds: string[]
}): Promise<SelectorRow[]> {
    return fetchWithInFilter({
        ids: params.selectorIds,
        fetchByIds: async (selectorIds) => {
            const rows =
                await params.deps.storage.search.getSelectorRows(selectorIds)
            return rows.map((row) => ({
                id: row.id,
                metadata:
                    (row.metadata as Record<string, unknown> | null) ?? {},
            }))
        },
    })
}

export async function getRelatedTextSelectors(params: {
    deps: FunctionHandlerDeps
    ownerContentEntityId: string
    allowedSelectorTypes?: SelectorType[]
}): Promise<RelatedTextSelector[]> {
    const directTargetIds = [
        ...new Set(
            await params.deps.storage.search.getRelationshipTargets(
                params.ownerContentEntityId,
            ),
        ),
    ]
    if (directTargetIds.length === 0) {
        return []
    }

    const attachedSelectorRows = await fetchWithInFilter({
        ids: directTargetIds,
        fetchByIds: async (targetIds) => {
            return params.deps.storage.search.getRelationshipSourcesForTargets(
                targetIds,
            )
        },
    })

    const selectorIds = [
        ...new Set([
            ...directTargetIds,
            ...(attachedSelectorRows ?? [])
                .map((row) => row.source_id)
                .filter((id): id is string => typeof id === 'string'),
        ]),
    ]

    const selectorRows = await loadSelectorRows({
        deps: params.deps,
        selectorIds,
    })

    const selectorsById = new Map<string, RelatedTextSelector>()
    for (const row of selectorRows) {
        const selectorType = normalizeSelectorType(row.metadata.selector_type)
        if (
            !selectorType ||
            !(params.allowedSelectorTypes ?? DEFAULT_SELECTOR_TYPES).includes(
                selectorType,
            )
        ) {
            continue
        }

        const searchableContent = await resolveSearchableSelectorContent({
            deps: params.deps,
            selectorId: row.id,
            contentRow: row.metadata,
        })
        if (searchableContent == null) {
            continue
        }

        selectorsById.set(row.id, {
            contentEntityId: row.id,
            text: searchableContent.text,
        })
    }

    return Array.from(selectorsById.values())
}
