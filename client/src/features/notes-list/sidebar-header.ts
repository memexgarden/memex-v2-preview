import type { DashboardViewType } from '@/features/dashboard/utils/get-dashboard-view-state'

/** On a phone the sheet already says what it shows, so the note editor takes the place of the title row. A nested note keeps the row for its Back button. */
export function hidesNotesTitle(params: {
    usesSidebarHeader: boolean
    canNavigateBack: boolean | undefined
    dashboardViewType: DashboardViewType | undefined
}): boolean {
    return (
        params.usesSidebarHeader &&
        params.canNavigateBack !== true &&
        params.dashboardViewType === 'mobilePhone'
    )
}
