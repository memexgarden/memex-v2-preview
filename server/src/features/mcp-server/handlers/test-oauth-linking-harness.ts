import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { afterEach, beforeEach, onTestFinished, vi } from "vitest";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { buildMemexInstanceDiscovery } from "@app/common/features/self-hosting/utils/discovery";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { runHandlerEffect } from "~/features/core/handlers/handler-effect";
import { InstanceAuthError } from "~/features/auth/types";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import type { TestBackend } from "~/features/core/tests/api";
import { FeatureFlagsLogic } from "~/features/feature-flags/logic/feature-flags-logic";
import type { FeatureFlagOperations } from "~/features/feature-flags/types";
import type { SelfHostedServerConfig } from "~/features/self-hosting/runtime/config";
import { createPublicGatewayRuntime } from "~/features/self-hosting/runtime/public-gateway-runtime";
import { McpServerStorage } from "../storage/mcp-server-storage";
import { McpServerLogic } from "../utils/mcp-server";
import { fetchPublicGatewayRequest } from "memex-edge-router/worker";
// @ts-expect-error Cloudflare worker entrypoint is plain ESM JS without declaration files.
import webStaticAssetsWorker from "memex-web-static-assets/worker";

export const HOSTED_ORIGIN = "https://memex.garden";
export const SELF_HOSTED_ORIGIN = "https://memex.example.com";
const FUNCTIONS_INTERNAL_ORIGIN = "http://always-on-functions.internal";
export const VALID_SESSION_TOKEN = "valid-memex-session-jwt";

export function createPkcePair(
  verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
) {
  const challenge = createHash("sha256")
    .update(verifier)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return { verifier, challenge };
}

export function createMcpStorage(db: TestBackend["serviceClient"]) {
  return {
    mcpServer: new McpServerStorage({ db }),
    user: new UsersStorage({ storage: db as unknown as CommonDataClient }),
  };
}

type HarnessOptions = {
  /** The database of the requests. Discovery needs none. */
  db?: TestBackend["serviceClient"];
  /** The user of each session token that the auth service accepts. */
  sessions?: Map<string, string>;
};

function createMcpDeps({
  request,
  db,
  sessions = new Map(),
}: HarnessOptions & { request: Request }): FunctionHandlerDeps {
  return {
    request,
    storage: db ? createMcpStorage(db) : {},
    services: {
      authAdmin: {
        getUserForAccessToken: async (token: string) => {
          const userId = sessions.get(token);
          return userId
            ? { user: { id: userId }, error: null }
            : {
                user: null,
                error: new InstanceAuthError("Invalid session", 401),
              };
        },
        verifyAccessTokenClaims: async (token: string) => {
          const userId = sessions.get(token);
          return userId
            ? { userId, claims: { sub: userId }, error: null }
            : {
                userId: null,
                claims: null,
                error: new Error("Invalid token"),
              };
        },
      },
    },
    mcpRuntimeWorkflow: {
      chargeUsageBalance: async () => undefined,
      isFeatureEnabledForUser: ((deps, userId, flagId) =>
        new FeatureFlagsLogic(deps).isFeatureEnabledForUser(
          userId,
          flagId,
        )) satisfies FeatureFlagOperations["isFeatureEnabledForUser"],
    },
  } as unknown as FunctionHandlerDeps;
}

export function createHostedEdgeEnv() {
  return {
    STORAGE_ORIGIN: "http://storage.internal",
    REST_ORIGIN: "http://rest.internal",
    REALTIME_ORIGIN: "http://realtime.internal",
    PROVIDER_RUNTIME_ORIGIN: "http://provider.internal",
    TRANSCRIPTION_ORIGIN: "http://transcription.internal",
    HUGGING_FACE_ORIGIN: "https://huggingface.co",
    PUBLIC_HOST: "memex.garden",
    MEMEX_PUBLIC_ORIGIN: HOSTED_ORIGIN,
    MEMEX_PUBLISHABLE_KEY: "test-publishable-key",
    MEMEX_EXTENSION_IDS: "jafcdndekgfbdajgmkiogbjackacckdp",
    IMAGE_BUCKET: "images",
    ALWAYS_ON_FUNCTIONS_ORIGIN: FUNCTIONS_INTERNAL_ORIGIN,
    SERVERLESS_FUNCTIONS_ORIGIN: "http://serverless-functions.internal",
    AUTH_ORIGIN: "http://auth.internal",
  };
}

function createSelfHostedGatewayConfig(
  publicOrigin = SELF_HOSTED_ORIGIN,
): SelfHostedServerConfig {
  return {
    host: "127.0.0.1",
    port: 3210,
    discovery: buildMemexInstanceDiscovery({
      instanceId: "00000000-0000-4000-8000-000000000002",
      displayName: "Self-Hosted Test Memex",
      serverVersion: "1.0.0",
      protocolVersion: 1,
      minExtensionVersion: "0.0.0",
      maxExtensionVersion: null,
      recommendedExtensionVersion: "1.0.0",
      publicOrigin,
      publishableKey: "test-publishable-key",
      adminPath: "settings",
      serverUpdatePath: "settings",
      extensionIds: ["jafcdndekgfbdajgmkiogbjackacckdp"],
      capabilities: {
        emailAuth: true,
        crossInstanceCollaboration: false,
      },
    }),
    compatibilityRecordId: "compat-test",
    allowedCorsOrigins: [publicOrigin],
    allowedExtensionOrigins: [],
    allowedExtensionIds: ["jafcdndekgfbdajgmkiogbjackacckdp"],
    adminEmails: [],
    pairingTtlMs: 300_000,
    maxRequestBodyBytes: 25 * 1024 * 1024,
    viewerProxyClearSiteData: false,
    stateRoot: "/tmp/memex-test-state",
    releaseChannel: "stable",
    schemaVersion: 1,
    databaseUrl: "http://127.0.0.1:54321",
    serviceRoleKey: "test-service-role-key",
    imageBucket: "images",
    storageWritesPaused: false,
    useDedicatedStorageGateway: false,
    upstreams: {
      gateway: "http://127.0.0.1:54321",
      auth: "http://127.0.0.1:54321",
      rest: "http://127.0.0.1:54321",
      storage: "http://127.0.0.1:54321",
      realtime: "http://127.0.0.1:54321",
      functions: "http://127.0.0.1:54321",
      providerRuntime: "http://127.0.0.1:54322",
      transcriptionRuntime: "http://127.0.0.1:54323",
      modelOrigin: "https://huggingface.co",
    },
    socialContent: {
      mode: "disabled",
      twitter: { enabled: false },
      youtube: { enabled: false },
      reddit: { enabled: false },
    },
  } as unknown as SelfHostedServerConfig;
}

// Clients have no user, so the removal of the test users leaves them behind.
function deleteClientAfterTest(
  db: TestBackend["serviceClient"],
  clientId: string,
) {
  onTestFinished(async () => {
    const { error } = await db
      .from("mcp_oauth_clients")
      .delete()
      .eq("client_id", clientId);
    if (error) throw error;
  });
}

export function createTestHarness(options: HarnessOptions = {}) {
  const dispatchMcpServer = async (request: Request): Promise<Response> => {
    const logic = new McpServerLogic(createMcpDeps({ ...options, request }));
    const response = await runHandlerEffect(logic.execute(undefined), request);
    if (options.db && request.url.endsWith("/oauth/register") && response.ok) {
      const { client_id } = await response.clone().json();
      deleteClientAfterTest(options.db, client_id);
    }
    return response;
  };

  const dispatchHostedGateway = async (
    request: Request,
  ): Promise<{
    response: Response;
    hitStaticAssets: boolean;
    hitEdgeRouter: boolean;
  }> => {
    const edgeEnv = createHostedEdgeEnv();
    let hitStaticAssets = false;
    let hitEdgeRouter = false;

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const upstreamUrl =
          input instanceof Request
            ? input.url
            : input instanceof URL
              ? input.toString()
              : String(input);
        if (!upstreamUrl.startsWith(FUNCTIONS_INTERNAL_ORIGIN)) {
          throw new Error(`Unexpected upstream fetch in test: ${upstreamUrl}`);
        }
        const upstreamRequest =
          input instanceof Request
            ? input
            : new Request(
                upstreamUrl,
                init?.body
                  ? ({
                      ...init,
                      duplex: "half",
                    } as RequestInit)
                  : init,
              );
        return dispatchMcpServer(upstreamRequest);
      });

    try {
      const url = new URL(request.url);
      if (url.pathname.startsWith("/api/")) {
        hitEdgeRouter = true;
        const response = await fetchPublicGatewayRequest(request, edgeEnv);
        return { response, hitStaticAssets, hitEdgeRouter };
      }

      const response = await webStaticAssetsWorker.fetch(request, {
        EDGE_ROUTER: {
          fetch: async (forwarded: Request) => {
            hitEdgeRouter = true;
            return fetchPublicGatewayRequest(forwarded, edgeEnv);
          },
        },
        ASSETS: {
          fetch: async () => {
            hitStaticAssets = true;
            return new Response("<html>static marketing</html>", {
              status: 200,
              headers: { "content-type": "text/html" },
            });
          },
        },
      });
      return { response, hitStaticAssets, hitEdgeRouter };
    } finally {
      fetchSpy.mockRestore();
    }
  };

  const dispatchSelfHostedGateway = async (
    request: Request,
    publicOrigin = SELF_HOSTED_ORIGIN,
  ): Promise<Response> => {
    const runtime = createPublicGatewayRuntime(
      createSelfHostedGatewayConfig(publicOrigin),
    );
    const incomingUrl = new URL(request.url);
    const headersObj: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      headersObj[key.toLowerCase()] = value;
    });
    if (!headersObj.host) {
      headersObj.host = incomingUrl.host;
    }
    const fakeIncomingMessage = {
      method: request.method,
      url: `${incomingUrl.pathname}${incomingUrl.search}`,
      headers: headersObj,
    } as unknown as IncomingMessage;

    const normalizedUrl = runtime.normalizeLocalRequest(
      fakeIncomingMessage,
      incomingUrl,
    );
    if (!normalizedUrl) {
      return new Response("Not routed to local function", { status: 404 });
    }

    const forwardedHeaders = new Headers();
    for (const [key, value] of Object.entries(fakeIncomingMessage.headers)) {
      if (typeof value === "string") {
        forwardedHeaders.set(key, value);
      } else if (Array.isArray(value)) {
        forwardedHeaders.set(key, value.join(", "));
      }
    }

    const body =
      request.method === "GET" ||
      request.method === "HEAD" ||
      request.method === "OPTIONS"
        ? undefined
        : await request.arrayBuffer();

    const routedRequest = new Request(normalizedUrl.toString(), {
      method: request.method,
      headers: forwardedHeaders,
      body,
    });
    return dispatchMcpServer(routedRequest);
  };

  return {
    dispatchMcpServer,
    dispatchHostedGateway,
    dispatchSelfHostedGateway,
  };
}

export async function registerClient(
  dispatch: (request: Request) => Promise<Response>,
  origin: string,
  body: Record<string, unknown>,
) {
  const response = await dispatch(
    new Request(`${origin}/api/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  const payload = (await response.json()) as Record<string, unknown>;
  return { response, payload };
}

export async function callMcpInitialize(
  dispatch: (request: Request) => Promise<Response>,
  origin: string,
  accessToken?: string,
) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (accessToken) {
    headers.authorization = `Bearer ${accessToken}`;
  }
  return dispatch(
    new Request(`${origin}/api/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: {
            name: "blackbox-test-client",
            version: "1.0.0",
          },
        },
      }),
    }),
  );
}

/**
 * Registers the hooks of the linking suite: each test starts without the OAuth
 * origin variables and gets them and the mocks back after it.
 */
export function clearMcpOAuthEnvForEachTest() {
  const originalPublicOrigin = process.env.MEMEX_PUBLIC_ORIGIN;
  const originalMcpAuthUrl = process.env.MEMEX_MCP_AUTH_URL;

  beforeEach(() => {
    delete process.env.MEMEX_PUBLIC_ORIGIN;
    delete process.env.MEMEX_MCP_AUTH_URL;
  });

  afterEach(() => {
    if (originalPublicOrigin === undefined) {
      delete process.env.MEMEX_PUBLIC_ORIGIN;
    } else {
      process.env.MEMEX_PUBLIC_ORIGIN = originalPublicOrigin;
    }
    if (originalMcpAuthUrl === undefined) {
      delete process.env.MEMEX_MCP_AUTH_URL;
    } else {
      process.env.MEMEX_MCP_AUTH_URL = originalMcpAuthUrl;
    }
    vi.restoreAllMocks();
  });
}
