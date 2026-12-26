import {
  buildCheckoutUrl,
  DASHBOARD_PATH,
} from "@/features/app-entry-points/types";

export const resolveWebsiteUpgradePath = buildCheckoutUrl;

export const resolveWebsiteStartFreePath = (): string => DASHBOARD_PATH;
