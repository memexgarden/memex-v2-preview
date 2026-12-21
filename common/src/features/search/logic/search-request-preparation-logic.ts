import { parseIsoDate } from '@app/common/utils/normalize-date-from-free-text/standard-date'
import type { SearchContentInput } from '../../cloud-functions/services/types'
import {
    buildPreparedSearchRequestBase,
    extractQueryAndTagNames,
    type PreparedSearchRequestBase,
} from '../utils/stream-search'

async function parseSearchDate(value: string): Promise<number | undefined> {
    if (!value.trim()) return undefined
    const date = value.trim()
    if (/^\d{10}$|^\d{13}$/.test(date)) {
        return Number(date) * (date.length === 10 ? 1000 : 1)
    }
    const isoTimestamp = parseIsoDate(date)
    if (isoTimestamp !== undefined) return isoTimestamp ?? undefined
    const { normalizeDateFromFreeText } =
        await import('@app/common/utils/normalize-date-from-free-text')
    return normalizeDateFromFreeText(date) ?? undefined
}

export type SearchRequestPreparationLogicDependencies = {
    userId: string
    getTagIdsByName(
        userId: string,
        tagNames: string[],
    ): Promise<Array<{ id: string; name?: string }>>
}

export class SearchRequestPreparationLogic {
    constructor(
        private readonly deps: SearchRequestPreparationLogicDependencies,
    ) {}

    async prepareSearchRequestBase(
        input: SearchContentInput,
    ): Promise<PreparedSearchRequestBase> {
        const { tagNames } = extractQueryAndTagNames(input)
        const resolvedTags =
            tagNames.length > 0
                ? await this.deps.getTagIdsByName(this.deps.userId, tagNames)
                : []
        const resolvedTagNames = resolvedTags.every(
            (tagSnapshot) => typeof tagSnapshot.name === 'string',
        )
            ? new Set(
                  resolvedTags.map((tagSnapshot) =>
                      tagSnapshot.name!.trim().toLowerCase(),
                  ),
              )
            : null
        const unresolvedTagNames = resolvedTagNames
            ? tagNames.filter(
                  (tagName) =>
                      !resolvedTagNames.has(tagName.trim().toLowerCase()),
              )
            : resolvedTags.length === tagNames.length
              ? []
              : tagNames
        if (unresolvedTagNames.length > 0) {
            throw new Error(
                `Could not resolve requested tag${unresolvedTagNames.length === 1 ? '' : 's'} by exact name: ${unresolvedTagNames.map((tagName) => `"${tagName}"`).join(', ')}`,
            )
        }
        const resolvedTagIds = resolvedTags.map((tagSnapshot) => tagSnapshot.id)

        let start = input.timeRange?.start
        let end = input.timeRange?.end
        if (start == null && input.dateFrom)
            start = await parseSearchDate(input.dateFrom)
        if (end == null && input.dateTo)
            end = await parseSearchDate(input.dateTo)

        return buildPreparedSearchRequestBase(input, {
            userId: this.deps.userId,
            resolvedTagIds,
            timeRange: { start, end },
        })
    }
}
