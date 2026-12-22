import type { WelcomeScreenOperationBase } from "./welcome-screen-state";
import { getWelcomeScreenWebViewUrl } from "./welcome-screen-launch";
export const getMobileDashboardUrl = (base: WelcomeScreenOperationBase) =>
  getWelcomeScreenWebViewUrl(base.services, "/dashboard");
