import { Empty, EmptyDescription } from '@/features/core/ui/coss/empty'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/features/core/ui/coss/table'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    SEARCH_PERFORMANCE_MODES,
    SEARCH_PERFORMANCE_TRIGGERS,
} from '@app/common/features/search/performance-types'
import {
    SearchActivityLogic,
    SEARCH_ACTIVITY_WINDOW_DAYS,
    type SearchActivityLogicState,
} from '../activity-logic'
import {
    SEARCH_PERFORMANCE_MODE_LABELS,
    SEARCH_PERFORMANCE_TRIGGER_LABELS,
} from '@app/common/features/search/performance-format'
import {
    formatCount,
    formatDate,
    formatDateTime,
    isWithinLastDays,
} from '../activity-helpers'
import {
    ActivitySection,
    SectionError,
    SectionLoading,
    ValueRow,
} from './activity-parts'
import { RecentSearchesSection } from './activity-recent-searches'
import { SpeedSection } from './activity-speed'
import { SettingsPageProps } from './types'

const GLOBAL_PENDING_TEXT =
    'Everyone’s numbers are computed once a day. They show here after the next daily run.'

export function ActivityPage({ context }: SettingsPageProps) {
    const { logic, state } = useLogic({
        LogicClass: SearchActivityLogic,
        deps: { bgModules: context.bgModules },
    })
    return (
        <>
            <SpeedSection
                state={state}
                onModeChange={logic.setSpeedMode}
                onActionChange={logic.setSpeedAction}
                onPeriodChange={logic.setSpeedPeriod}
            />
            <SearchesSection state={state} />
            <RecentSearchesSection
                state={state}
                onShowMore={() => void logic.loadMoreRecentSearches()}
            />
            <SavedItemsSection state={state} />
            <MeasurementSection />
        </>
    )
}

function SearchesSection({ state }: { state: SearchActivityLogicState }) {
    const { summary } = state
    return (
        <ActivitySection id="settings-activity-searches" title="Searches">
            {summary ? (
                <SearchesContent summary={summary} />
            ) : state.loadSummaryState === 'error' ? (
                <SectionError message="Your search counts could not be loaded. Try again later." />
            ) : (
                <SectionLoading label="Loading your search counts" />
            )}
        </ActivitySection>
    )
}

function SearchesContent({
    summary,
}: {
    summary: NonNullable<SearchActivityLogicState['summary']>
}) {
    const { user, queryHistory, trackedSince } = summary
    if (user.searchCount === 0 && queryHistory.deduplicatedCount === 0) {
        return (
            <Empty>
                <EmptyDescription>
                    No searches yet. Your searches show here after you search
                    Memex.
                </EmptyDescription>
            </Empty>
        )
    }
    return (
        <>
            <ValueRow
                title={`Last ${SEARCH_ACTIVITY_WINDOW_DAYS} days`}
                description={
                    trackedSince == null
                        ? 'Searches that ended with results, no results or an error. No speed records are available.'
                        : isWithinLastDays(
                                trackedSince,
                                SEARCH_ACTIVITY_WINDOW_DAYS,
                            )
                          ? `Searches that ended with results, no results or an error. Your oldest available speed record is from ${formatDateTime(trackedSince)}.`
                          : `Searches that ended with results, no results or an error. Your oldest available speed record is from ${formatDate(trackedSince)}.`
                }
                value={user.searchCount.toLocaleString()}
            />
            {user.searchCount > 0 && (
                <div className="grid gap-4 md:grid-cols-2">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead scope="col">Type</TableHead>
                                <TableHead scope="col" className="text-right">
                                    Searches
                                </TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {SEARCH_PERFORMANCE_MODES.map((mode) => (
                                <TableRow key={mode}>
                                    <TableCell>
                                        {SEARCH_PERFORMANCE_MODE_LABELS[mode]}
                                    </TableCell>
                                    <TableCell className="text-right">
                                        {user.countsByMode[
                                            mode
                                        ].toLocaleString()}
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead scope="col">Kind</TableHead>
                                <TableHead scope="col" className="text-right">
                                    Searches
                                </TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {SEARCH_PERFORMANCE_TRIGGERS.map((trigger) => (
                                <TableRow key={trigger}>
                                    <TableCell>
                                        {
                                            SEARCH_PERFORMANCE_TRIGGER_LABELS[
                                                trigger
                                            ]
                                        }
                                    </TableCell>
                                    <TableCell className="text-right">
                                        {user.countsByTrigger[
                                            trigger
                                        ].toLocaleString()}
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </div>
            )}
            <ValueRow
                title="All-time search history"
                description={`Text and AI searches${
                    queryHistory.firstSearchAt
                        ? ` since ${formatDate(queryHistory.firstSearchAt)}`
                        : ''
                }. ${formatCount(queryHistory.rawEventCount, 'search request', 'search requests')}, grouped into ${formatCount(queryHistory.deduplicatedCount, 'search', 'searches')}. A request joins the same search when its query and search type match and it follows the previous matching request by no more than 10 minutes.`}
                value={queryHistory.deduplicatedCount.toLocaleString()}
            />
        </>
    )
}

function SavedItemsSection({ state }: { state: SearchActivityLogicState }) {
    const { summary } = state
    return (
        <ActivitySection id="settings-activity-saved" title="Saved items">
            {summary ? (
                <SavedItemsContent summary={summary} />
            ) : state.loadSummaryState === 'error' ? (
                <SectionError message="Your saved items could not be loaded. Try again later." />
            ) : (
                <SectionLoading label="Loading your saved items" />
            )}
        </ActivitySection>
    )
}

function SavedItemsContent({
    summary,
}: {
    summary: NonNullable<SearchActivityLogicState['summary']>
}) {
    const { global, savedItems } = summary
    const activeUsersText = global
        ? `${formatCount(global.savedItems.activeUserCount, 'user', 'users')} active in the last ${global.windowDays} days`
        : ''
    return (
        <>
            <ValueRow
                title="Your saved items"
                description="Items in your library. Highlights are not counted."
                value={savedItems.userCount.toLocaleString()}
            />
            {global ? (
                <>
                    <ValueRow
                        title="Everyone’s saved items"
                        description="All users together."
                        value={global.savedItems.totalCount.toLocaleString()}
                    />
                    {global.savedItems.activeUserCount > 0 && (
                        <ValueRow
                            title="Median per active user"
                            description={`Half of the ${activeUsersText} saved more, half fewer.`}
                            value={global.savedItems.medianPerActiveUser.toLocaleString()}
                        />
                    )}
                    {savedItems.userPercentile != null && (
                        <ValueRow
                            title="Your percentile"
                            description={
                                savedItems.userPercentile >= 100
                                    ? `The estimate puts your saved item count above nearly all others among the ${activeUsersText}.`
                                    : `You have saved more items than about ${savedItems.userPercentile}% of the ${activeUsersText}.`
                            }
                            value={`${savedItems.userPercentile}%`}
                        />
                    )}
                </>
            ) : (
                <p className="text-sm text-muted-foreground">
                    {GLOBAL_PENDING_TEXT}
                </p>
            )}
        </>
    )
}

function MeasurementSection() {
    return (
        <ActivitySection id="settings-activity-measure" title="What we measure">
            <div className="flex flex-col gap-2 text-sm">
                <p>
                    For each search, we record its type, the kinds of filters
                    you used (not their values), the results page, the timings
                    and the number of results, plus the country and continent
                    the request came from.
                </p>
                <p>We record no IP address and no city.</p>
                <p>
                    The query text stays in your existing search history. It is
                    not part of the speed record.
                </p>
                <p>Speed records are kept for 180 days.</p>
                <p>
                    Everyone’s numbers are aggregates over all users, computed
                    each night.
                </p>
            </div>
        </ActivitySection>
    )
}
