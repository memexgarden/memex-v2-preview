import { Button } from '@/features/core/ui/coss/button'
import { Empty, EmptyDescription } from '@/features/core/ui/coss/empty'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/features/core/ui/coss/table'
import { getNativeTitle } from '@/utils/native-title'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    formatSearchPerformanceDuration,
    SEARCH_PERFORMANCE_MODE_LABELS,
} from '@app/common/features/search/performance-format'
import type { SearchActivityLogicState } from '../activity-logic'
import { formatDateTime } from '../activity-helpers'
import { ActivitySection, SectionError, SectionLoading } from './activity-parts'

export function RecentSearchesSection({
    state,
    onShowMore,
}: {
    state: SearchActivityLogicState
    onShowMore: () => void
}) {
    const { recentSearches, loadRecentSearchesState } = state
    const trackedSince = state.summary?.trackedSince
    return (
        <ActivitySection
            id="settings-activity-recent"
            title="Recent searches"
            description="Your text and AI searches, newest first. Refinements count repeat submissions, filter changes and further pages grouped with the same search."
        >
            {recentSearches.length === 0 ? (
                loadRecentSearchesState === 'error' ? (
                    <SectionError message="Your recent searches could not be loaded. Try again later." />
                ) : loadRecentSearchesState === 'success' ? (
                    <Empty>
                        <EmptyDescription>
                            No searches yet. Your text and AI searches show here
                            after you search Memex.
                        </EmptyDescription>
                    </Empty>
                ) : (
                    <SectionLoading label="Loading your recent searches" />
                )
            ) : (
                <>
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead scope="col">Search</TableHead>
                                <TableHead
                                    scope="col"
                                    className="hidden md:table-cell"
                                >
                                    Type
                                </TableHead>
                                <TableHead
                                    scope="col"
                                    className="hidden md:table-cell"
                                >
                                    Date
                                </TableHead>
                                <TableHead
                                    scope="col"
                                    className="hidden text-right md:table-cell"
                                >
                                    Refinements
                                </TableHead>
                                <TableHead
                                    scope="col"
                                    className="hidden text-right md:table-cell"
                                >
                                    Results
                                </TableHead>
                                <TableHead scope="col" className="text-right">
                                    Speed
                                </TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {recentSearches.map((entry) => (
                                <TableRow key={entry.id}>
                                    {/* Takes the free width and cuts the query to it; below md, a second line shows the type and the date. */}
                                    <TableCell className="w-full max-w-0">
                                        <div className="flex flex-col gap-1">
                                            <LazyTooltip
                                                content={getNativeTitle(
                                                    entry.query,
                                                )}
                                                render={
                                                    <span className="max-w-sm truncate" />
                                                }
                                            >
                                                {entry.query}
                                            </LazyTooltip>
                                            <span className="truncate text-xs text-muted-foreground md:hidden">
                                                {`${SEARCH_PERFORMANCE_MODE_LABELS[entry.mode]} · ${formatDateTime(entry.searchedAt)}`}
                                            </span>
                                        </div>
                                    </TableCell>
                                    <TableCell className="hidden md:table-cell">
                                        {
                                            SEARCH_PERFORMANCE_MODE_LABELS[
                                                entry.mode
                                            ]
                                        }
                                    </TableCell>
                                    <TableCell className="hidden md:table-cell">
                                        {formatDateTime(entry.searchedAt)}
                                    </TableCell>
                                    <TableCell className="hidden text-right md:table-cell">
                                        {entry.refinementCount.toLocaleString()}
                                    </TableCell>
                                    <TableCell className="hidden text-right md:table-cell">
                                        {entry.resultCount?.toLocaleString() ??
                                            '–'}
                                    </TableCell>
                                    <TableCell className="text-right">
                                        {entry.resultsPaintedMs != null
                                            ? formatSearchPerformanceDuration(
                                                  entry.resultsPaintedMs,
                                              )
                                            : '–'}
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                    {recentSearches.some(
                        (entry) => entry.resultsPaintedMs == null,
                    ) && (
                        <p className="text-sm text-muted-foreground">
                            {`A “–” under Speed means that no speed was measured.${
                                trackedSince
                                    ? ` Speed tracking started for you on ${formatDateTime(trackedSince)}, so earlier searches have no speed.`
                                    : ''
                            }`}
                        </p>
                    )}
                    {loadRecentSearchesState === 'error' && (
                        <SectionError message="More searches could not be loaded. Try again." />
                    )}
                    {state.hasMoreRecentSearches && (
                        <Button
                            variant="outline"
                            size="sm"
                            loading={loadRecentSearchesState === 'running'}
                            aria-label="Show more searches"
                            onClick={onShowMore}
                            className="self-start"
                        >
                            Show more
                        </Button>
                    )}
                </>
            )}
        </ActivitySection>
    )
}
