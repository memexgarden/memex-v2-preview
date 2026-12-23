export interface QueuedLinkSave {
  id: string;
  userId: string;
  apiUrl: string;
  url: string;
  createdAt: number;
  status: "pending" | "sending" | "failed";
  error?: string;
}

export interface WelcomeAsyncStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface WelcomeStorageInterface {
  getMobileActionSidebarVisibility(): Promise<boolean | null>;
  setMobileActionSidebarVisibility(isVisible: boolean): Promise<void>;
  readLinkSaveQueue(): Promise<QueuedLinkSave[]>;
  writeLinkSaveQueue(items: QueuedLinkSave[]): Promise<void>;
  buildPreloadStorageStatements(params: {
    sharedPayload?: unknown;
    colorThemePreference: "light" | "dark" | "system";
  }): string;
  buildSharePayloadInjectionScript(params: { sharedPayload: unknown }): string;
}
