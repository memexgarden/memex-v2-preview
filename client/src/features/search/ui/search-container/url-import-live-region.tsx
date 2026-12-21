import type { SearchResultPreviewMode } from '../result-cards/utils/top-level-helpers'

export const getSearchResultPreviewModeTooltip = (
    mode: SearchResultPreviewMode,
): string =>
    mode === 'chunks'
        ? 'Showing matched chunks in result previews. Click to show the original saved content instead.'
        : 'Showing original saved content in result previews. Click to show matched chunks instead.'

export const UrlImportLiveRegion = ({
    announcement,
}: {
    announcement: string
}) => (
    <div
        className="sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="url-import-live-region"
    >
        {announcement}
    </div>
)
