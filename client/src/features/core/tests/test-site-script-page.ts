import type { Window as TestWindow } from "happy-dom";
import { vi } from "vitest";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupBaseContentScriptServices } from "@/features/core/live/services/content-script/base";
import { createSessionAccountReader } from "@/features/core/utils/save-account";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

/** Use the constructors of the isolated page for the site scripts' DOM checks. */
export async function setupSiteScriptPage(url: string, html: string) {
  const app = await setupSharedReadApp();
  const page = window as unknown as TestWindow;
  page.happyDOM.setURL(url);
  for (const name of [
    "Element",
    "HTMLElement",
    "HTMLAnchorElement",
    "HTMLButtonElement",
    "HTMLImageElement",
    "HTMLVideoElement",
    "SVGElement",
    "SVGSVGElement",
    "DOMParser",
    "MutationObserver",
    "MouseEvent",
  ] as const)
    vi.stubGlobal(name, page[name]);
  document.body.innerHTML = html;
  const deps = {
    webExtAPIs: app.webExtAPIs,
    window,
    document,
    runtimeConfig: createAppRuntimeConfig(),
    bgModules: app.bgModules,
    readSaveAccount: createSessionAccountReader(app.bgModules.auth),
  };
  const services = setupBaseContentScriptServices(deps);
  return { app, siteDeps: { ...deps, getServices: () => services } };
}
