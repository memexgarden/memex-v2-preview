import type { BackgroundModuleDeps } from "@/background-worker/common";
import type { PageInteractionsBrowserServiceInterface } from "../services/types";
import type { RecentlyUsedTagsStorageInterface } from "../storage/recently-used-tags-storage";
import type { RemoteMediaServiceInterface } from "../services/remote-media";
import type { SignedObjectUploadStorageInterface } from "../storage/signed-object-upload-storage";
import type { PageInteractionsEvent } from "../logic/types";

export interface PageInteractionsBackgroundDeps extends BackgroundModuleDeps {
  browser: PageInteractionsBrowserServiceInterface;
  recentlyUsedTagsStorage: RecentlyUsedTagsStorageInterface;
  remoteMediaService: RemoteMediaServiceInterface;
  signedObjectUploadStorage: SignedObjectUploadStorageInterface;
}

/** What an operation of the page-interactions Background Logic receives. */
export interface OperationContext {
  deps: PageInteractionsBackgroundDeps;
  events: { emitDetached(event: PageInteractionsEvent): void };
  /** The tab of the current RPC call. Read it when the operation starts. */
  getCallingTabId: () => number | undefined;
}
