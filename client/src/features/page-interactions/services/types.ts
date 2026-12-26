import type { Effect } from "effect";
import type {
  MemexExtensionCommand,
  MemexExtensionCommandResponse,
} from "@app/common/features/web-extension-api/utils/command-bridge-protocol";
import type {
  PageEntity,
  SubstackPostEntity,
} from "@app/common/features/page-interactions/types";
import type { TypedMessageListener } from "@/features/web-extension-api/utils/wake-event";
import type { PageContent } from "../types";

export interface SupportedCurrentWindowTabImportPreview {
  tabId: number;
  title: string;
  url: string;
  faviconUrl?: string;
}

export interface UnsupportedCurrentWindowTabImportPreview {
  tabId?: number;
  title: string;
  url?: string;
  faviconUrl?: string;
  reason: string;
}

export interface CurrentWindowTabImportPreview {
  supportedTabs: SupportedCurrentWindowTabImportPreview[];
  unsupportedTabs: UnsupportedCurrentWindowTabImportPreview[];
}

export interface PageInteractionsServiceInterface {
  getPageEntityDataFromTab(
    tabId: number,
  ): Effect.Effect<Partial<PageEntity | SubstackPostEntity>, unknown>;
  getCurrentWindowTabImportPreview(
    callingTabId?: number,
  ): Effect.Effect<CurrentWindowTabImportPreview, unknown>;
  extractPageContentFromTabId(
    tabId: number,
  ): Effect.Effect<PageContent, unknown>;
}

export type PageNavigationListener = (details: {
  tabId: number;
  frameId: number;
  url: string;
}) => void;

export type PageRuntimeMessageListener = (event: {
  message: MemexExtensionCommand | null | undefined;
  sender: { id?: string; frameId?: number; origin?: string; url?: string };
  sendResponse: (response: MemexExtensionCommandResponse) => void;
}) => boolean | undefined;

export interface PageInteractionsBrowserServiceInterface {
  getRuntimeId(): string;
  onRuntimeMessage(
    listener: TypedMessageListener<
      MemexExtensionCommand["type"],
      PageRuntimeMessageListener
    >,
  ): () => void;
  onHistoryStateUpdated(listener: PageNavigationListener): () => void;
  onNavigationCommitted(listener: PageNavigationListener): () => void;
  onTabUpdated(
    listener: (event: {
      tabId: number;
      changedUrl?: string;
      url?: string;
    }) => void,
  ): () => void;
  onTabRemoved(listener: (tabId: number) => void): () => void;
  /** Returns nothing outside the extension, where no alarm ever fires. */
  onRepeatingAlarm(listener: (name: string) => void): (() => void) | undefined;
  createRepeatingAlarm(name: string, periodInMinutes: number): void;
  /** Runs when a hidden page is shown again, also after the computer wakes. */
  onPageVisible(listener: () => void): () => void;
  setBadgeText(params: { text: string; tabId?: number }): Promise<void>;
  getTab(tabId: number): Promise<{ url?: string }>;
  getActiveTab(): Promise<{ id?: number; url?: string } | undefined>;
  createTab(url: string): Promise<{ id?: number }>;
  openExtensionPage(path: string): void;
  openWindow(url: string): void;
}

/**
 * What the user's content changes ask a client to do. The database names the
 * changed content entities and nothing about their shape, so a client reloads
 * them through its normal read API.
 */
export type ContentChangesRealtimeUpdate =
  | { type: "changed"; entityIds: string[] }
  /** Changes were missed or too many: reload everything shown. */
  | { type: "resyncRequired" };

export interface ContentChangesRealtimeServiceInterface {
  /**
   * Listens to the content changes of the user until `stop`. After a
   * reconnect it replays the changes it missed. Starting again for the same
   * user only replaces `onUpdate`.
   */
  start(params: {
    userId: string;
    onUpdate(update: ContentChangesRealtimeUpdate): void;
    runSubscriptionTask(
      work: Effect.Effect<void, unknown>,
      onFailure: (error: unknown) => void,
    ): () => void;
    onLeave(
      work: Effect.Effect<void, unknown>,
      onFailure: (error: unknown) => void,
    ): void;
  }): void;
  stop(): void;
}

export type ContentProcessingStageStatus =
  "pending" | "running" | "completed" | "failed" | "skipped";

export type ContentProcessingOverallStatus =
  "queued" | "running" | "completed" | "failed";

export type ContentProcessingRealtimeChange = {
  subscriptionId: string;
  jobId: string;
  contentEntityId: string | null;
  fetchStatus: ContentProcessingStageStatus;
  enrichmentStatus: ContentProcessingStageStatus;
  indexingStatus: ContentProcessingStageStatus;
  autoTaggingStatus: ContentProcessingStageStatus;
  overallStatus: ContentProcessingOverallStatus;
};

type ContentProcessingRealtimeReady = {
  subscriptionId: string;
  jobId: string;
};

type ContentProcessingRealtimeError = ContentProcessingRealtimeReady & {
  error: Error;
};

export interface ContentProcessingRealtimeServiceInterface {
  subscribe(params: {
    subscriptionId: string;
    jobId: string;
    onReady(ready: ContentProcessingRealtimeReady): void;
    onChange(change: ContentProcessingRealtimeChange): void;
    onError(error: ContentProcessingRealtimeError): void;
    /**
     * Called when the transcription server reports progress for the job.
     * Carries no data; read it with
     * `getContentProcessingTranscriptionProgress`.
     */
    onTranscriptionProgress?(update: ContentProcessingRealtimeReady): void;
  }): void;
  unsubscribe(subscriptionId: string): void;
}

export interface RemotePdfSource {
  bytes: Uint8Array;
  resolvedSourceUrl: string;
  contentDisposition: string | null;
}

export interface RemoteMediaServiceInterface {
  fetchPdfSource(sourceUrl: string): Effect.Effect<RemotePdfSource, unknown>;
}
