import type {
  ContentChangesRealtimeServiceInterface,
  ContentProcessingRealtimeServiceInterface,
  PageInteractionsServiceInterface,
} from "@/features/page-interactions/services/types";
import type { AppAuthServiceInterface } from "@/features/auth/services/types";
import type { SharedServices } from "../shared/types";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import type { TwitterServiceInterface } from "@/features/twitter/services/types";
import type {
  CommonClientServiceDeps,
  CommonClientServices,
} from "@/features/core/live/services/types";
import type { CloudFunctionRequestHeadersProvider } from "@app/common/features/cloud-functions/services/types";
import type { RemoteClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import type { PermissionsServiceInterface } from "@/features/permissions/services/types";
import type { AiRuntimeServiceInterface } from "@/features/ai-runtime/services/types";
import type { MemexCompatibilityErrorEnvelope } from "@app/common/features/self-hosting/types";

export type BackgroundServices = SharedServices &
  Omit<CommonClientServices, "auth"> & {
    pageInteractions: PageInteractionsServiceInterface;
    contentProcessingRealtime: ContentProcessingRealtimeServiceInterface;
    contentChangesRealtime: ContentChangesRealtimeServiceInterface;
    auth: AppAuthServiceInterface;
    twitter: TwitterServiceInterface;
    permissions: PermissionsServiceInterface;
    aiRuntime?: AiRuntimeServiceInterface;
  };

export interface BackgroundServicesDeps extends CommonClientServiceDeps {
  getServices(): BackgroundServices;
  adminUpdate?: SharedServices["adminUpdate"];
  webExtAPIs: typeof chrome;
  db: CommonDataClient;
  getApiUrl: () => string;
  getFunctionsUrl: () => string;
  getPublishableKey: () => string;
  fetch?: typeof fetch;
  getFunctionRequestHeaders?: CloudFunctionRequestHeadersProvider;
  onCompatibilityError?: (
    envelope: MemexCompatibilityErrorEnvelope,
  ) => void | Promise<void>;
  contentScriptRpcClient: RemoteClient<ContentScriptRemoteInterface>;
  optionsScriptRpcClient: RemoteClient<OptionsScriptRemoteInterface>;
}
