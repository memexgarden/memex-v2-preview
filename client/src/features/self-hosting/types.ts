import type { Effect } from "effect";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type { AuthServiceInterface } from "@app/common/features/auth/services/types";
import type { MemexWebRuntimeConfig } from "@app/common/features/self-hosting/utils/runtime-config";
import type { SearchQualityWarning } from "@app/common/features/search/types";
import type { ErrorHandlingBackgroundRemoteInterface } from "@/features/error-handling/logic/types";
import type { AdminUpdateServiceInterface } from "./services/types";
import type { FeatureSettingsGlobalPlugin } from "./ui/feature-settings-global-plugin";

export type FeatureSettingsReader = FeatureSettingsGlobalPlugin["reader"];

/** What an action reported; the page shows it in the section of that action. */
export type AdminActionMessage = { action: string; message: string };

export interface MobileInstanceBridgeServiceInterface {
  postMessage(message: string): void;
}

export interface ExtensionPairingServiceInterface {
  createCode(input: {
    publicOrigin: string;
    extensionId: string;
    instanceId: string;
    nonce: string;
    session: Pick<
      AuthSessionPayload,
      "accessToken" | "refreshToken" | "expiresAt"
    >;
  }): Effect.Effect<{ code: string; expiresAt: number }, unknown>;
}

export interface AiSearchSetupProps {
  services: { adminUpdate: AdminUpdateServiceInterface };
  bgModules: {
    auth: Pick<AuthServiceInterface, "refreshIdToken">;
    errorHandling: ErrorHandlingBackgroundRemoteInterface;
  };
  /** What was missing for the last AI search. Each kind opens the setup once. */
  warning?: SearchQualityWarning;
  /** The setup opens also each time this number goes up from 0. */
  openRequest?: number;
  /** AI search works from now on, or more items were indexed. */
  onReady: () => void;
}

export interface SelfHostingAdminPageProps {
  auth: Pick<AuthServiceInterface, "refreshIdToken">;
  runtime: MemexWebRuntimeConfig;
  errorHandling: ErrorHandlingBackgroundRemoteInterface;
}
