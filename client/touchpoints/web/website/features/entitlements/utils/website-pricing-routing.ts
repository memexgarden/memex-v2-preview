import {
  buildCheckoutUrl,
  DASHBOARD_PATH,
} from "@/features/app-entry-points/utils/app-entry-points";

export const resolveWebsiteUpgradePath = buildCheckoutUrl;

export const resolveWebsiteStartFreePath = (): string => DASHBOARD_PATH;
