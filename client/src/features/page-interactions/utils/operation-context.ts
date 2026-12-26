import type { Effect } from "effect";
import type { ConnectionServiceInterface } from "@/features/connection/services/types";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type {
  PageInteractionsBrowserServiceInterface,
  RemoteMediaServiceInterface,
} from "../services/types";
import type { RecentlyUsedTagsStorageInterface } from "../storage/recently-used-tags-storage";
import type { SignedObjectUploadStorageInterface } from "../storage/signed-object-upload-storage";
import type { PageInteractionsEvent } from "../logic/types";

export interface PageInteractionsBackgroundDeps extends BackgroundModuleDeps {
  annotationLocks: LockManager;
  annotationBackups: {
    hasDraft(params: {
      userId: string;
      annotationId: string;
      savedAt: number;
    }): Effect.Effect<boolean, unknown>;
    removeDraft(params: {
      userId: string;
      annotationId: string;
      savedAt: number;
    }): Effect.Effect<void, unknown>;
    setDraftPrivacy(params: {
      userId: string;
      annotationId: string;
      isPrivate: boolean;
    }): Effect.Effect<void, unknown>;
    removeDeletedDrafts(params: {
      userId: string;
      annotationIds: string[];
      pageId?: string;
    }): Effect.Effect<void, unknown>;
  };
  browser: PageInteractionsBrowserServiceInterface;
  connection: ConnectionServiceInterface;
  recentlyUsedTagsStorage: RecentlyUsedTagsStorageInterface;
  remoteMediaService: RemoteMediaServiceInterface;
  signedObjectUploadStorage: SignedObjectUploadStorageInterface;
}

/** What an operation of the page-interactions Background Logic receives. */
export interface OperationContext {
  deps: PageInteractionsBackgroundDeps;
  getRunSignal: () => AbortSignal;
  events: { emitDetached(event: PageInteractionsEvent): void };
  /** The tab of the current RPC call. Read it when the operation starts. */
  getCallingTabId: () => number | undefined;
  /** Runs a read bound to both the background module lifetime and the RPC call signal. */
  withRpcReadSignal: <T>(
    read: (signal: AbortSignal) => Promise<T>,
  ) => Promise<T>;
}
