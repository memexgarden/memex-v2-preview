import type {
  InstanceStorageSettings,
  InstanceStorageUpdate,
} from "@app/common/features/self-hosting/utils/storage-settings";
import type { Effect } from "effect";
import type { MemexPrices } from "@app/common/features/memex-services/types";
import type {
  MemexPerformanceStatusResponse,
  MemexPerformanceUpdatePayload,
} from "@app/common/features/self-hosting/utils/performance";
import type {
  InstanceFeatureSettings,
  InstanceFeatureUpdate,
  InstanceMemexServices,
  InstanceSearchBackfill,
} from "@app/common/features/self-hosting/utils/feature-settings";
import type {
  MemexReleaseRecord,
  MemexUpdateChoice,
  MemexUpdatePreferences,
  MemexUpdateState,
} from "@app/common/features/self-hosting/utils/releases";
import type { MemexCompatibilityResponse } from "@app/common/features/self-hosting/utils/contracts";
import type { MemexCompatibilityErrorEnvelope } from "@app/common/features/self-hosting/types";
import type {
  InstanceBackupSettings,
  InstanceBackupUpdate,
} from "@app/common/features/self-hosting/utils/backup-settings";
import type { memexExchangePairingCodeResponseSchema } from "@app/common/features/self-hosting/utils/pairing";

export type AdminUpdatePrompt = {
  state: MemexUpdateState;
  release: MemexReleaseRecord | null;
  preferences: MemexUpdatePreferences;
  dismissed: boolean;
};

/** The part of `GET /api/admin/status` that the update flow reads. */
export type AdminStatus = {
  operations?: {
    lastUpdate?: {
      state?: unknown;
      failedAt?: unknown;
      error?: unknown;
    } | null;
  };
};

/** `GET /api/setup/state`. */
export type InstanceSetupState = {
  needsAdmin: boolean;
  instanceSetupPending: boolean;
  publicOrigin: string;
  oauthProviders: string[];
  defaults: {
    socialProviderMode: "disabled";
  };
};

/** The body of `POST /api/setup/features`. */
export type InstanceSetupFeatures = {
  openRouterApiKey?: string;
  socialProviderMode: "disabled" | "memex";
  socialProviderKey?: string;
  memexSocialProviderRapidApiHost?: string;
  googleClientId?: string;
  googleClientSecret?: string;
  githubClientId?: string;
  githubClientSecret?: string;
  twitterClientId?: string;
  twitterClientSecret?: string;
};

export type InstanceBackupsResponse = {
  settings: InstanceBackupSettings;
  backups: string[];
};

export type AdminUpdateCredentials = {
  publicOrigin: string;
  accessToken: string;
};

export interface AdminUpdateServiceInterface {
  check(
    params: AdminUpdateCredentials & { signal: AbortSignal },
  ): Effect.Effect<AdminUpdatePrompt, unknown>;
  saveChoice(
    params: AdminUpdateCredentials & { choice: MemexUpdateChoice },
  ): Promise<MemexUpdatePreferences>;
  requestUpdate(
    auth: AdminUpdateCredentials,
  ): Promise<Pick<AdminUpdatePrompt, "state" | "release">>;
  getPerformance(
    params: AdminUpdateCredentials & { signal?: AbortSignal },
  ): Promise<MemexPerformanceStatusResponse>;
  savePerformance(
    params: AdminUpdateCredentials & {
      payload: MemexPerformanceUpdatePayload;
    },
  ): Promise<MemexPerformanceStatusResponse>;
  getStorage(
    params: AdminUpdateCredentials & { signal: AbortSignal },
  ): Promise<InstanceStorageSettings>;
  saveStorage(
    params: AdminUpdateCredentials & { payload: InstanceStorageUpdate },
  ): Promise<InstanceStorageSettings>;
  getBackups(
    params: AdminUpdateCredentials & { signal: AbortSignal },
  ): Promise<InstanceBackupsResponse>;
  saveBackups(
    params: AdminUpdateCredentials & { payload: InstanceBackupUpdate },
  ): Promise<InstanceBackupSettings>;
  getFeatures(
    params: AdminUpdateCredentials & { signal: AbortSignal },
  ): Promise<InstanceFeatureSettings>;
  saveFeature(
    params: AdminUpdateCredentials & { payload: InstanceFeatureUpdate },
  ): Promise<InstanceFeatureSettings>;
  getSearchBackfill(
    params: AdminUpdateCredentials & { signal: AbortSignal },
  ): Promise<InstanceSearchBackfill>;
  queueSearchBackfill(
    auth: AdminUpdateCredentials,
  ): Promise<InstanceSearchBackfill>;
  getMemexServices(
    params: AdminUpdateCredentials & { signal: AbortSignal },
  ): Promise<InstanceMemexServices>;
  getPrices(params: {
    publicOrigin: string;
    signal: AbortSignal;
  }): Effect.Effect<MemexPrices, unknown>;
  requestMemexServices(
    auth: AdminUpdateCredentials,
  ): Promise<{ connectUrl: string }>;
  confirmMemexServices(
    params: AdminUpdateCredentials & { signal: AbortSignal },
  ): Promise<InstanceMemexServices>;
  saveMemexServicesApiKey(
    params: AdminUpdateCredentials & { apiKey: string },
  ): Promise<InstanceMemexServices>;
  disconnectMemexServices(
    auth: AdminUpdateCredentials,
  ): Promise<InstanceMemexServices>;
  restart(auth: AdminUpdateCredentials): Promise<{ restarting: boolean }>;
  status(
    params: AdminUpdateCredentials & { signal?: AbortSignal },
  ): Promise<AdminStatus | null>;
  serverVersion(publicOrigin: string): Promise<string>;
  setupState(params: {
    publicOrigin: string;
    signal?: AbortSignal;
  }): Promise<InstanceSetupState>;
  startSetupProviderVerification(
    params: AdminUpdateCredentials & {
      input: { provider: string; clientId: string; clientSecret: string };
      signal: AbortSignal;
    },
  ): Promise<{ id: string; url: string }>;
  setupProviderVerificationStatus(
    params: AdminUpdateCredentials & { id: string; signal: AbortSignal },
  ): Promise<{ status: "pending" | "checking" | "verified" | "failed" }>;
  saveSetupFeatures(
    params: AdminUpdateCredentials & { features: InstanceSetupFeatures },
  ): Promise<{ restarting: boolean }>;
  /** Creates the first admin account of an instance that has none. */
  createSetupAdmin(params: {
    publicOrigin: string;
    email: string;
    password: string;
  }): Promise<void>;
}

export interface ExtensionPermissionsServiceInterface {
  removeOrigins(origins: string[]): Effect.Effect<void, unknown>;
}

export interface ExtensionUpdateServiceInterface {
  getExtensionVersion(): string;
  canRequestUpdate(): boolean;
  requestUpdate(): Promise<unknown>;
  setBadgeText(text: string): Promise<void>;
  setTitle(title: string): Promise<void>;
  openExtensionPage(path: string): Promise<unknown>;
  isExtensionPageOpen(path: string): Promise<boolean>;
  createAlarm(params: {
    name: string;
    delayInMinutes?: number;
    periodInMinutes: number;
  }): Promise<void>;
  clearAlarm(name: string): Promise<boolean>;
  onAlarm(listener: (name: string) => void): void;
  onUpdateAvailable(listener: () => void): void;
  reload(): void;
}

export interface BackendProfileHttpServiceInterface {
  getCompatibility(params: {
    publicOrigin: string;
    extensionVersion: string;
    instanceId: string;
  }): Effect.Effect<
    MemexCompatibilityResponse | MemexCompatibilityErrorEnvelope,
    unknown
  >;
  exchangePairingCode(params: {
    publicOrigin: string;
    instanceId: string;
    nonce: string;
    code: string;
  }): Effect.Effect<
    ReturnType<typeof memexExchangePairingCodeResponseSchema.parse>,
    unknown
  >;
}
