const DASHBOARD_AUTH_REDIRECT_PENDING_AT_KEY =
  "memex-dashboard-auth-redirect-pending-at";

export class WebsiteSessionStorage {
  constructor(private readonly deps: { window: Window | null }) {}

  getDashboardAuthRedirectPendingAt(): string | null {
    try {
      return (
        this.deps.window?.sessionStorage.getItem(
          DASHBOARD_AUTH_REDIRECT_PENDING_AT_KEY,
        ) ?? null
      );
    } catch {
      return null;
    }
  }

  setDashboardAuthRedirectPendingAt(value: string): void {
    this.deps.window?.sessionStorage.setItem(
      DASHBOARD_AUTH_REDIRECT_PENDING_AT_KEY,
      value,
    );
  }

  clearDashboardAuthRedirectPendingAt(): void {
    this.deps.window?.sessionStorage.removeItem(
      DASHBOARD_AUTH_REDIRECT_PENDING_AT_KEY,
    );
  }
}
