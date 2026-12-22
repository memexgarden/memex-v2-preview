import {
  MEMEX_DISCOVERY_SCHEMA_VERSION,
  MEMEX_PROTOCOL_VERSION,
  memexInstanceDiscoverySchema,
  type MemexInstanceDiscovery,
} from "@app/common/features/self-hosting/utils/contracts";
import {
  appendMemexEndpointPath,
  resolveMemexApiUrl,
  resolveMemexPublicEndpoints,
} from "@app/common/features/core/utils/public-endpoints";
import { permissionPatternForOrigin } from "./profiles";

export const HOSTED_INSTANCE_ID = "00000000-0000-4000-8000-000000000001";
const OFFICIAL_EXTENSION_ID = "jafcdndekgfbdajgmkiogbjackacckdp";

function originsFromDiscovery(discovery: MemexInstanceDiscovery): string[] {
  return Array.from(
    new Set(
      [
        discovery.publicOrigin,
        discovery.appUrl,
        discovery.apiUrl,
        discovery.functionsUrl,
        discovery.providerRuntimeUrl,
        discovery.transcriptionUrl,
        discovery.authUrl,
        discovery.authApiUrl,
        discovery.storageUrl,
        discovery.imagesUrl,
        discovery.mediaUrl,
      ].map((value) => permissionPatternForOrigin(value)),
    ),
  );
}

/** Memex Cloud describes itself without a request to its server. */
export function createHostedDiscovery({
  hostedAppOrigin,
  hostedWebAppOrigin,
  extensionVersion,
  publishableKey,
}: {
  hostedAppOrigin: string;
  hostedWebAppOrigin: string;
  extensionVersion: string;
  publishableKey: string;
}): MemexInstanceDiscovery {
  const endpoints = resolveMemexPublicEndpoints(hostedAppOrigin);
  const webAppEndpoints = resolveMemexPublicEndpoints(hostedWebAppOrigin);
  const realtimeUrl = new URL("/api/v1/realtime", endpoints.publicOrigin);
  realtimeUrl.protocol = realtimeUrl.protocol === "https:" ? "wss:" : "ws:";
  const draft = {
    schemaVersion: MEMEX_DISCOVERY_SCHEMA_VERSION,
    instanceId: HOSTED_INSTANCE_ID,
    displayName: "Memex Cloud",
    serverVersion: extensionVersion,
    protocolVersion: MEMEX_PROTOCOL_VERSION,
    minExtensionVersion: "0.0.0",
    maxExtensionVersion: null,
    recommendedExtensionVersion: extensionVersion,
    compatibilityUrl: resolveMemexApiUrl(
      endpoints.publicOrigin,
      "compatibility",
    ),
    publicOrigin: endpoints.publicOrigin,
    appUrl: webAppEndpoints.dashboardUrl,
    apiUrl: endpoints.apiUrl,
    functionsUrl: endpoints.functionsUrl,
    providerRuntimeUrl: endpoints.providerRuntimeUrl,
    transcriptionUrl: endpoints.transcriptionUrl,
    publishableKey,
    authUrl: endpoints.authUrl,
    extensionPairingUrl: appendMemexEndpointPath(
      endpoints.authUrl,
      "extension-pairing",
    ),
    adminUrl: `${endpoints.publicOrigin}/settings`,
    serverUpdateUrl: `${endpoints.publicOrigin}/settings`,
    authApiUrl: endpoints.authApiUrl,
    storageUrl: endpoints.storageUrl,
    realtimeUrl: realtimeUrl.toString().replace(/\/$/, ""),
    imagesUrl: endpoints.mediaUrl,
    mediaUrl: endpoints.mediaUrl,
    extensionIds: [OFFICIAL_EXTENSION_ID],
    capabilities: {
      emailAuth: true,
      crossInstanceCollaboration: false,
    },
  };
  return memexInstanceDiscoverySchema.parse({
    ...draft,
    permissionOrigins: originsFromDiscovery(draft as MemexInstanceDiscovery),
  });
}
