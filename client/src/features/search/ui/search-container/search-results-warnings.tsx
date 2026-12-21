import type { ReactNode } from 'react'
import type { SearchQualityWarning } from '@app/common/features/search/search-warnings'
import {
    Alert,
    AlertAction,
    AlertDescription,
} from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { CircleAlertIcon } from '@/features/icons'
import type { SearchLogicState } from './logic'

function ResultsWarning({
    testId,
    action,
    children,
}: {
    testId: string
    action?: ReactNode
    children: ReactNode
}) {
    return (
        <div className="box-border flex w-full justify-center pb-3">
            <Alert
                role="status"
                aria-live="polite"
                data-testid={testId}
                className="w-full max-w-xl"
                variant="warning"
            >
                <CircleAlertIcon aria-hidden="true" />
                <AlertDescription>{children}</AlertDescription>
                {action}
            </Alert>
        </div>
    )
}

/** What an admin of a self-hosted instance can set up to get better results. */
const SETUP_WARNINGS: Partial<
    Record<SearchQualityWarning, { message: string; action: string }>
> = {
    openrouter_key_missing: {
        message: 'AI search is not set up. These results match text only.',
        action: 'Set up',
    },
    memex_credits_exhausted: {
        message:
            'This server has no Memex credits left for AI search. These results match text only.',
        action: 'Add credits',
    },
}

/** Why the search results below are worse or fewer than they should be. */
export function SearchResultsWarnings({
    searchQualityWarning,
    searchPaginationWarning,
    onSetUpAiSearch,
}: Pick<
    SearchLogicState,
    'searchQualityWarning' | 'searchPaginationWarning'
> & { onSetUpAiSearch: () => void }) {
    const setup = searchQualityWarning && SETUP_WARNINGS[searchQualityWarning]
    return (
        <>
            {setup && (
                <ResultsWarning
                    testId="search-setup-warning"
                    action={
                        <AlertAction>
                            <Button
                                size="xs"
                                variant="outline"
                                onClick={onSetUpAiSearch}
                            >
                                {setup.action}
                            </Button>
                        </AlertAction>
                    }
                >
                    {setup.message}
                </ResultsWarning>
            )}
            {searchQualityWarning === 'search_quality_degraded' && (
                <ResultsWarning testId="search-quality-warning">
                    Search quality is temporarily reduced because part of the
                    search could not complete.
                </ResultsWarning>
            )}
            {searchPaginationWarning === 'search_pagination_unavailable' && (
                <ResultsWarning testId="search-pagination-warning">
                    More results are temporarily unavailable. Try this search
                    again.
                </ResultsWarning>
            )}
        </>
    )
}
