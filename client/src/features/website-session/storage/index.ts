const DASHBOARD_AUTH_REDIRECT_PENDING_AT_KEY =
    'memex-dashboard-auth-redirect-pending-at'

export class WebsiteSessionStorage {
    constructor(private readonly windowObject: Window | null) {}

    getDashboardAuthRedirectPendingAt(): string | null {
        try {
            return (
                this.windowObject?.sessionStorage.getItem(
                    DASHBOARD_AUTH_REDIRECT_PENDING_AT_KEY,
                ) ?? null
            )
        } catch {
            return null
        }
    }

    setDashboardAuthRedirectPendingAt(value: string): void {
        this.windowObject?.sessionStorage.setItem(
            DASHBOARD_AUTH_REDIRECT_PENDING_AT_KEY,
            value,
        )
    }

    clearDashboardAuthRedirectPendingAt(): void {
        this.windowObject?.sessionStorage.removeItem(
            DASHBOARD_AUTH_REDIRECT_PENDING_AT_KEY,
        )
    }
}
