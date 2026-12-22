import { Logic } from "@app/common/features/core/logic/logic";
import type { WebsiteSessionStorage } from "../storage/website-session-storage";
import type { WebsiteSessionBackgroundRemoteInterface } from "./types";

export interface WebsiteSessionBackgroundDeps {
  storage: WebsiteSessionStorage;
  now: () => number;
}

export class WebsiteSessionBackgroundLogic
  extends Logic<WebsiteSessionBackgroundDeps, Record<string, never>>
  implements WebsiteSessionBackgroundRemoteInterface
{
  constructor(deps: WebsiteSessionBackgroundDeps) {
    super({ deps, initialState: {} });
  }

  getDashboardAuthRedirectPendingAt(): number | null {
    const pendingAt = this.deps.storage.getDashboardAuthRedirectPendingAt();
    return pendingAt != null ? Number(pendingAt) : null;
  }

  markDashboardAuthRedirectPending(): void {
    this.deps.storage.setDashboardAuthRedirectPendingAt(
      this.deps.now().toString(),
    );
  }

  clearDashboardAuthRedirectPending(): void {
    this.deps.storage.clearDashboardAuthRedirectPendingAt();
  }
}
