import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import { PageInteractionsBackgroundLogic } from "@/features/page-interactions/logic/page-interactions-background-logic";
import type { PageInteractionsBackgroundDeps } from "@/features/page-interactions/utils/operation-context";
import { BrowserConnectionService } from "@/features/connection/services/browser-connection-service";
import { BrowserPageInteractionsService } from "@/features/page-interactions/services/browser-page-interactions-service";
import { RemoteMediaService } from "@/features/page-interactions/services/remote-media-service";
import { RecentlyUsedTagsStorage } from "@/features/page-interactions/storage/recently-used-tags-storage";
import { SignedObjectUploadStorage } from "@/features/page-interactions/storage/signed-object-upload-storage";
import { getFunctionsUrl } from "@/features/core/live/setup/database-client";

export function createPageInteractionsBackground(
  deps: BackgroundModuleDeps &
    Pick<PageInteractionsBackgroundDeps, "annotationBackups">,
) {
  return new PageInteractionsBackgroundLogic({
    ...deps,
    annotationLocks: navigator.locks,
    browser: new BrowserPageInteractionsService({
      browser: deps.webExtAPIs,
      wakeEvents: deps.wakeEvents,
      getWindow: () => window,
    }),
    connection: new BrowserConnectionService(),
    recentlyUsedTagsStorage: new RecentlyUsedTagsStorage({
      storage: deps.webExtAPIs.storage.local,
    }),
    remoteMediaService: new RemoteMediaService({
      fetch: globalThis.fetch.bind(globalThis),
      functionsUrl: getFunctionsUrl(),
    }),
    signedObjectUploadStorage: new SignedObjectUploadStorage({
      fetch: globalThis.fetch.bind(globalThis),
    }),
  });
}
