export interface WebsiteSessionBackgroundRemoteInterface {
    getDashboardAuthRedirectPendingAt(): number | null
    markDashboardAuthRedirectPending(): void
    clearDashboardAuthRedirectPending(): void
}
