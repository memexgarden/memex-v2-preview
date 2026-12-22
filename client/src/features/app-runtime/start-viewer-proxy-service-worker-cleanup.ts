import { BrowserServiceWorkerService } from "./services/browser-service-worker-service";
import type { ServiceWorkerServiceInterface } from "./services/types";
import { unregisterViewerProxyServiceWorkers } from "./unregister-viewer-proxy-service-workers";

function createBrowserServiceWorkerService():
  ServiceWorkerServiceInterface | undefined {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return;
  }

  return new BrowserServiceWorkerService({
    serviceWorkers: navigator.serviceWorker,
  });
}

export function startViewerProxyServiceWorkerCleanup(): void {
  const serviceWorkers = createBrowserServiceWorkerService();
  if (serviceWorkers) {
    unregisterViewerProxyServiceWorkers(serviceWorkers);
  }
}
