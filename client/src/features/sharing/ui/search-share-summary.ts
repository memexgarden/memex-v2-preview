import type { SharedSearchScopeDefinition } from '@app/common/features/sharing/types'

export const buildSearchShareSummary = (
    definition: SharedSearchScopeDefinition,
): Array<{
    label: string
    value: string
}> => {
    const rows: Array<{
        label: string
        value: string
    }> = []
    if (definition.query?.trim()) {
        rows.push({
            label: 'Query',
            value: definition.query.trim(),
        })
    }
    if (definition.tag_ids?.length) {
        rows.push({
            label: 'Tags',
            value: `${definition.tag_ids.length} selected`,
        })
    }
    if (definition.contentTypes?.length) {
        rows.push({
            label: 'Content types',
            value: definition.contentTypes.join(', '),
        })
    }
    if (definition.sortBy) {
        rows.push({
            label: 'Sort',
            value:
                definition.sortBy === 'date-desc'
                    ? 'Newest First'
                    : 'Oldest first',
        })
    }
    if (
        definition.timeRange?.start != null ||
        definition.timeRange?.end != null
    ) {
        rows.push({
            label: 'Time range',
            value: [
                definition.timeRange.start != null ? 'From set' : null,
                definition.timeRange.end != null ? 'Until set' : null,
            ]
                .filter(Boolean)
                .join(' | '),
        })
    }
    return rows
}

export const buildExistingLinkSummary = (
    definition: SharedSearchScopeDefinition,
): string | null => {
    const summary = buildSearchShareSummary(definition)
        .map((row) => `${row.label}: ${row.value}`)
        .join(' · ')
    return summary.trim().length ? summary : null
}
