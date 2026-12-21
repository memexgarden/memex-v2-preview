export const KINDLE_IMPORT_AUTH_QUERY_PARAM = 'kindleImport'
export const KINDLE_IMPORT_AUTH_QUERY_VALUE = 'auth'

/** The URL returns from signing in to finish a Kindle import on the dashboard. */
export function isKindleImportAuthIntent(search: string): boolean {
    return (
        new URLSearchParams(search).get(KINDLE_IMPORT_AUTH_QUERY_PARAM) ===
        KINDLE_IMPORT_AUTH_QUERY_VALUE
    )
}
