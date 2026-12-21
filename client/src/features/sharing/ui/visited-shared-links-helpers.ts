import type { IconSource } from '@/features/icons/types'
import type { VisitedSharedLinkListItem } from '@app/common/features/sharing/types'
import { buildSearchShareSummary } from './search-share-summary'
import { BookmarkIcon, SearchIcon } from '@/features/icons'

const MAX_VISITED_SHARED_LINK_SUMMARY_LENGTH = 120

function truncateText(value: string, maxLength: number): string {
    if (value.length <= maxLength) {
        return value
    }
    return `${value.slice(0, maxLength - 1).trimEnd()}...`
}

export function resolveVisitedSharedLinkTitle(
    link: VisitedSharedLinkListItem,
): string {
    if (link.alias?.trim()) {
        return link.alias.trim()
    }
    if (link.title?.trim()) {
        return link.title.trim()
    }
    if (link.resourceType === 'search_scope') {
        const query = link.definition.query?.trim()
        if (query) {
            return truncateText(query, 48)
        }
        return 'Shared search'
    }
    return 'Shared item'
}

export function buildVisitedSharedLinkSummary(
    link: VisitedSharedLinkListItem,
): string | null {
    if (link.resourceType === 'library_entry') {
        return 'Type: Library item'
    }
    const summary = buildSearchShareSummary(link.definition)
        .map((row) => `${row.label}: ${row.value}`)
        .join(' · ')
    if (!summary.trim()) {
        return null
    }
    return truncateText(summary, MAX_VISITED_SHARED_LINK_SUMMARY_LENGTH)
}

export function getVisitedSharedLinkDescription(
    link: VisitedSharedLinkListItem,
): string | null {
    if (!link.description?.trim()) {
        return null
    }
    return truncateText(link.description.trim(), 96)
}

export function getVisitedSharedLinkIcon(
    link: VisitedSharedLinkListItem,
): IconSource {
    return link.resourceType === 'library_entry' ? BookmarkIcon : SearchIcon
}
