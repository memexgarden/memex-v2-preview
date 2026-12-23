import { LANDING_DEMO_WEB_APP_ORIGIN } from "@app/common/features/demo-mode/types";

function getLandingDemoAppOrigin(
  _location: Pick<Location, "hostname" | "origin" | "port" | "protocol">,
  configuredOrigin?: string,
): string {
  if (configuredOrigin) {
    return new URL(configuredOrigin).origin;
  }
  return LANDING_DEMO_WEB_APP_ORIGIN;
}

export function getLandingDemoBaseUrl(configuredOrigin?: string): string {
  return typeof window !== "undefined"
    ? getLandingDemoAppOrigin(window.location, configuredOrigin)
    : new URL(configuredOrigin || LANDING_DEMO_WEB_APP_ORIGIN).origin;
}
