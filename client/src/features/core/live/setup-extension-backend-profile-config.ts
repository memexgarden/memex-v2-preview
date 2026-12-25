import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";
import { configureExtensionBackendProfiles } from "@/features/self-hosting/utils/extension/backend-profiles";

/** Apart from the background setup, whose Background Logic no page may bundle. */
export function setupExtensionBackendProfileConfig(): void {
  const bundledWebAppOrigin = import.meta.env.VITE_MEMEX_WEB_APP_ORIGIN;
  const isLocalWebRuntime = Boolean(import.meta.env.VITE_IS_LOCAL_WEB_RUNTIME);
  const hostedAppOrigin =
    import.meta.env.VITE_MEMEX_PUBLIC_ORIGIN?.trim() ||
    HOSTED_MEMEX_PUBLIC_ORIGIN;
  const hostedWebAppOrigin =
    (isLocalWebRuntime && bundledWebAppOrigin?.trim()) || hostedAppOrigin;
  configureExtensionBackendProfiles({
    hostedAppOrigin,
    hostedWebAppOrigin,
    bundledWebAppOrigin,
    isLocalWebRuntime,
  });
}
