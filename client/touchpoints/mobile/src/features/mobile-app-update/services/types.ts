export interface ExpoUpdatesSnapshot {
  isStartupProcedureRunning: boolean;
  isUpdateAvailable: boolean;
  isUpdatePending: boolean;
  isChecking: boolean;
  isDownloading: boolean;
  availableUpdate?: unknown;
  downloadedUpdate?: unknown;
  checkError?: Error;
  downloadError?: Error;
  lastCheckForUpdateTimeSinceRestart?: Date;
}

export interface ExpoUpdatesServiceInterface {
  isAvailable(): boolean;
  /** Returns the same object until the state of an update changes. */
  getSnapshot(): ExpoUpdatesSnapshot;
  subscribeToSnapshot(listener: () => void): () => void;
  checkForUpdate(): Promise<{ isAvailable: boolean }>;
  fetchUpdate(): Promise<{ isNew: boolean }>;
  reload(params: {
    backgroundColor: string;
    spinnerColor: string;
  }): Promise<void>;
}

export interface AppLifecycleServiceInterface {
  isActive(): boolean;
  subscribe(listener: (isActive: boolean) => void): () => void;
  getSystemColorScheme(): "light" | "dark" | null | undefined;
  subscribeToSystemColorScheme(listener: () => void): () => void;
  subscribeWhenActive(listener: () => void): () => void;
  runAfterInteractions(listener: () => void): void;
  runAfterPaint(listener: () => void): void;
}

export interface MobileSystemUIServiceInterface {
  preventSplashAutoHide(): Promise<void>;
  hideSplash(): Promise<void>;
  setBackgroundColor(color: string): Promise<void>;
}
