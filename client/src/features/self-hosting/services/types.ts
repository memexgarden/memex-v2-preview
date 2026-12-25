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
    auth: AdminUpdateCredentials,
  ): Effect.Effect<AdminUpdatePrompt, unknown>;
  saveChoice(
    params: AdminUpdateCredentials & { choice: MemexUpdateChoice },
  ): Effect.Effect<MemexUpdatePreferences, unknown>;
  requestUpdate(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<Pick<AdminUpdatePrompt, "state" | "release">, unknown>;
  getPerformance(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<MemexPerformanceStatusResponse, unknown>;
  savePerformance(
    params: AdminUpdateCredentials & {
      payload: MemexPerformanceUpdatePayload;
    },
  ): Effect.Effect<MemexPerformanceStatusResponse, unknown>;
  getStorage(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceStorageSettings, unknown>;
  saveStorage(
    params: AdminUpdateCredentials & { payload: InstanceStorageUpdate },
  ): Effect.Effect<InstanceStorageSettings, unknown>;
  getBackups(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceBackupsResponse, unknown>;
  saveBackups(
    params: AdminUpdateCredentials & { payload: InstanceBackupUpdate },
  ): Effect.Effect<InstanceBackupSettings, unknown>;
  getFeatures(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceFeatureSettings, unknown>;
  saveFeature(
    params: AdminUpdateCredentials & { payload: InstanceFeatureUpdate },
  ): Effect.Effect<InstanceFeatureSettings, unknown>;
  getSearchBackfill(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceSearchBackfill, unknown>;
  queueSearchBackfill(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceSearchBackfill, unknown>;
  getMemexServices(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceMemexServices, unknown>;
  getPrices(publicOrigin: string): Effect.Effect<MemexPrices, unknown>;
  requestMemexServices(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<{ connectUrl: string }, unknown>;
  confirmMemexServices(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceMemexServices, unknown>;
  saveMemexServicesApiKey(
    params: AdminUpdateCredentials & { apiKey: string },
  ): Effect.Effect<InstanceMemexServices, unknown>;
  disconnectMemexServices(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceMemexServices, unknown>;
  restart(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<{ restarting: boolean }, unknown>;
  status(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<AdminStatus | null, unknown>;
  serverVersion(publicOrigin: string): Effect.Effect<string, unknown>;
  setupState(publicOrigin: string): Effect.Effect<InstanceSetupState, unknown>;
  startSetupProviderVerification(
    params: AdminUpdateCredentials & {
      input: { provider: string; clientId: string; clientSecret: string };
    },
  ): Effect.Effect<{ id: string; url: string }, unknown>;
  setupProviderVerificationStatus(
    params: AdminUpdateCredentials & { id: string },
  ): Effect.Effect<
    { status: "pending" | "checking" | "verified" | "failed" },
    unknown
  >;
  saveSetupFeatures(
    params: AdminUpdateCredentials & { features: InstanceSetupFeatures },
  ): Effect.Effect<{ restarting: boolean }, unknown>;
  /** Creates the first admin account of an instance that has none. */
  createSetupAdmin(params: {
    publicOrigin: string;
    email: string;
    password: string;
  }): Effect.Effect<void, unknown>;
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
