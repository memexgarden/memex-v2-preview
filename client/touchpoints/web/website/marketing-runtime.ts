import { createPublicWebsiteRuntime } from "@/features/core/live/create-public-website-runtime";
import { getPublicWebRuntime } from "../public-frontend-app";

export { createPublicWebsiteRuntime };

const browserRuntime =
  typeof window === "undefined"
    ? null
    : createPublicWebsiteRuntime(getPublicWebRuntime());

export function getPublicWebsiteRuntime() {
  if (!browserRuntime)
    throw new Error("SSR must supply its request-scoped frontend App");
  return browserRuntime;
}
