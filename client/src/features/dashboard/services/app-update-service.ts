import type { AppUpdateServiceInterface } from "./types";

const APP_SHELL_MANIFEST_URL = "/app-shell/manifest.json";
const APP_SHELL_MANIFEST_PROTOCOL_VERSION = 1;
const APP_SHELL_RESET_MESSAGE = "MEMEX_APP_SHELL_RESET";
const APP_SHELL_RESET_TIMEOUT_MS = 1_000;

/** Compares the running web build with the deployed one, and loads the latter. */
export class AppUpdateService implements AppUpdateServiceInterface {
  async isUpdateAvailable(signal?: AbortSignal): Promise<boolean> {
    // Only a built web app runs hashed scripts from its own web server:
    // the dev server and the extension have nothing to compare.
    if (
      !window.location.protocol.startsWith("http") ||
      !document.querySelector('script[src^="/assets/"]')
    ) {
      return false;
    }
    const response = await fetch(APP_SHELL_MANIFEST_URL, {
      cache: "no-store",
      signal,
    });
    signal?.throwIfAborted();
    if (!response.ok) {
      throw new Error(
        `App shell manifest request failed with HTTP ${response.status}`,
      );
    }
    const manifest: {
      enabled?: boolean;
      protocolVersion?: number;
      entryUrls?: string[];
    } = await response.json();
    signal?.throwIfAborted();
    if (
      manifest.enabled === false ||
      manifest.protocolVersion !== APP_SHELL_MANIFEST_PROTOCOL_VERSION
    ) {
      return false;
    }
    if (!manifest.entryUrls?.length) {
      throw new Error("App shell manifest lists no entry scripts");
    }
    // Entry file names carry a content hash, so a new build renames them.
    return !manifest.entryUrls.every((entryUrl) =>
      document.querySelector(`script[src="${CSS.escape(entryUrl)}"]`),
    );
  }

  async reload(): Promise<void> {
    await resetAppShellCache();
    window.location.reload();
  }
}

/** Makes the app-shell service worker, where one runs, drop its cached page. */
export async function resetAppShellCache(): Promise<void> {
  if (!("serviceWorker" in navigator)) {
    return;
  }
  const registration = await navigator.serviceWorker.getRegistration();
  const worker = registration?.active;
  if (!worker) {
    return;
  }
  const channel = new MessageChannel();
  let timeout: number | undefined;
  try {
    await new Promise<void>((resolve) => {
      timeout = window.setTimeout(resolve, APP_SHELL_RESET_TIMEOUT_MS);
      channel.port1.onmessage = () => resolve();
      worker.postMessage({ type: APP_SHELL_RESET_MESSAGE }, [channel.port2]);
    });
  } finally {
    window.clearTimeout(timeout);
    channel.port1.onmessage = null;
    channel.port1.close();
    channel.port2.close();
  }
}
