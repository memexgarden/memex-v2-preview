import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";

export async function createKindleImportServices({
  webExtAPIs,
  wakeEvents,
}: Pick<BackgroundModuleDeps, "webExtAPIs" | "wakeEvents">) {
  const [
    { KindleImportHttpService },
    { KindleImportBrowserService },
    { KindleImportAlarmStorage },
    { KindleHeldHighlightsStorage },
    { isExtensionCommandBridgeSender },
  ] = await Promise.all([
    import("@/features/kindle-import/services/kindle-import-http-service"),
    import("@/features/kindle-import/services/kindle-import-browser-service"),
    import("@/features/kindle-import/storage/kindle-import-alarm-storage"),
    import("@/features/kindle-import/storage/kindle-held-highlights-storage"),
    import("@/features/web-extension-api/utils/command-bridge"),
  ]);
  const browserService = new KindleImportBrowserService({
    webExtAPIs,
    alarmEvent: wakeEvents?.alarm,
  });
  return {
    httpService: new KindleImportHttpService({
      fetch: globalThis.fetch.bind(globalThis),
    }),
    browserService,
    alarmStorage: new KindleImportAlarmStorage({
      storage: webExtAPIs.storage.local,
    }),
    heldHighlightsStorage: new KindleHeldHighlightsStorage({
      storage: webExtAPIs.storage.local,
    }),
    isCommandBridgeSender: (sender: chrome.runtime.MessageSender) =>
      isExtensionCommandBridgeSender(sender, browserService.getRuntimeId()),
  };
}

export async function createKindleClippingsStorage({
  webExtAPIs,
  logger,
}: {
  webExtAPIs: typeof chrome;
  logger: LoggerServiceInterface;
}) {
  const { KindleClippingsToolStorage } =
    await import("@/features/kindle-clippings/storage/kindle-clippings-tool-storage");
  return new KindleClippingsToolStorage({
    storage: webExtAPIs.storage.local,
    getIndexedDB: getKindleClippingsIndexedDB,
    logger,
  });
}

function getKindleClippingsIndexedDB(): IDBFactory | undefined {
  if (typeof globalThis.indexedDB !== "undefined") {
    return globalThis.indexedDB;
  }

  try {
    return (globalThis as { self?: { indexedDB?: IDBFactory } }).self
      ?.indexedDB;
  } catch {
    return undefined;
  }
}
