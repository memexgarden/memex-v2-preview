export const OBSIDIAN_SIDEBAR_HOST_QUERY_PARAM = 'host'
export const OBSIDIAN_SIDEBAR_HOST_QUERY_VALUE = 'obsidian'

export function isObsidianHostedDashboard(search: string): boolean {
    return (
        new URLSearchParams(search).get(OBSIDIAN_SIDEBAR_HOST_QUERY_PARAM) ===
        OBSIDIAN_SIDEBAR_HOST_QUERY_VALUE
    )
}
