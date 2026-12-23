import { GlobalUIStorage } from "@/features/global-ui-state/storage/global-ui-storage";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import { PageInteractionsBackgroundLogic } from "@/features/page-interactions/logic/page-interactions-background-logic";
import { BrowserPageInteractionsService } from "@/features/page-interactions/services/browser-page-interactions-service";
import { RemoteMediaService } from "@/features/page-interactions/services/remote-media-service";
import { RecentlyUsedTagsStorage } from "@/features/page-interactions/storage/recently-used-tags-storage";
import { SignedObjectUploadStorage } from "@/features/page-interactions/storage/signed-object-upload-storage";
import { getFunctionsUrl } from "@/features/core/live/setup/database-client";

export function createPageInteractionsBackground(deps: BackgroundModuleDeps) {
  return new PageInteractionsBackgroundLogic({
    ...deps,
    annotationLocks: navigator.locks,
    annotationBackups: new GlobalUIStorage({
      storage: deps.webExtAPIs.storage.local,
      locks: navigator.locks,
    }),
    browser: new BrowserPageInteractionsService({
      browser: deps.webExtAPIs,
      getWindow: () => window,
    }),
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
