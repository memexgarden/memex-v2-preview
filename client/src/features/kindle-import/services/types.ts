import type { Effect } from "effect";
import type { TypedMessageListener } from "@/features/web-extension-api/utils/wake-event";
import type { KindleImportNotebookDomResponse } from "../utils/messages";

export type RuntimeMessageListener = Parameters<
  typeof chrome.runtime.onMessage.addListener
>[0];

export type KindleMessageListener = TypedMessageListener<
  string,
  RuntimeMessageListener
>;

export interface NotebookDomRequest {
  tabId: number;
  marketplaceDomain: string;
  since?: string | null;
}

export interface KindleImportBrowserServiceInterface {
  onAlarm(name: string, listener: () => void): () => void;
  onRuntimeMessage(listener: KindleMessageListener): () => void;
  getRuntimeId(): string;
  canScheduleAlarm(): boolean;
  hasAlarm(name: string): Promise<boolean>;
  clearAlarm(name: string): Promise<void>;
  scheduleAlarm(params: { name: string; periodInMinutes: number }): void;
  readWindowIsPopup(params: {
    windowId: number | undefined;
    onResult(isPopup: boolean): void;
  }): boolean;
  createLoginTab(url: string): Promise<void>;
  canUsePopupDomSync(): boolean;
  createSyncPopup(url: string): Promise<{ windowId: number; tabId: number }>;
  closeSyncPopup(windowId: number): Promise<void>;
  waitForTabComplete(tabId: number): Effect.Effect<void, unknown>;
  navigateSyncPopupTab(params: {
    tabId: number;
    url: string;
  }): Effect.Effect<void, unknown>;
  sendNotebookDomRequest(
    params: NotebookDomRequest,
  ): Promise<KindleImportNotebookDomResponse>;
}

export interface KindleImportHttpServiceInterface {
  getNotebookUrl(marketplaceDomain: string): string;
  getDigitalLibraryUrls(marketplaceDomain: string): string[];
  getKindleLibraryUrl(marketplaceDomain: string): string;
  fetchLibrarySearchPage(params: {
    marketplaceDomain: string;
    paginationToken?: string;
  }): Effect.Effect<string, unknown>;
  fetchNotebookPage(marketplaceDomain: string): Effect.Effect<string, unknown>;
  fetchDigitalLibraryPage(url: string): Effect.Effect<string, unknown>;
}

export interface KindleImportBridgeServiceInterface {
  canUseDirectExtensionRuntime(): boolean;
  sendStartLoginCommand(input: {
    marketplaceDomain?: string;
    syncsPerDay: number;
  }): Effect.Effect<void, Error>;
  /** Gives the message of a sync that saved only a part of the highlights. */
  sendForceSyncCommand(input?: {
    marketplaceDomain?: string;
  }): Effect.Effect<string | undefined, Error>;
}
