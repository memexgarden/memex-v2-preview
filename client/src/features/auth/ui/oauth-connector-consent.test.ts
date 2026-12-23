import { describe, expect, it, vi } from "vitest";
// @ts-expect-error Cloudflare Pages worker runtime is plain ESM JS without declaration files.
import { CloudflarePagesWorkerLogic } from "../../../../touchpoints/web/edge/cloudflare-pages-runtime.js";
import {
  getOAuthAuthorizeRouteState,
  resolveConnectorProviderIcon,
  resolveOAuthAuthorizationClientUrl,
  resolveOAuthAuthorizationCompleteUrl,
  resolveOAuthAuthorizationDenyUrl,
} from "./oauth-connector-consent";
import {
  buildValidAuthorizeSearch,
  HOSTED_ORIGIN,
  SELF_HOSTED_ORIGIN,
  setRuntimePublicOrigin,
  VALID_CODE_CHALLENGE,
  useHostedRuntimeConfig,
} from "./test-oauth-connector-consent";

describe("OAuth connector consent and web edge routing (black-box)", () => {
  useHostedRuntimeConfig();

  describe("CloudflarePagesWorkerLogic OAuth discovery routing", () => {
    it("forwards all RFC 8414 & RFC 9728 OAuth well-known paths to edgeRouterService instead of static assets or website", async () => {
      const edgeFetch = vi.fn(
        async (request: Request) =>
          new Response(
            JSON.stringify({
              forwardedPath: new URL(request.url).pathname,
            }),
            {
              status: 200,
              headers: { "content-type": "application/json" },
            },
          ),
      );
      const assetsFetch = vi.fn(
        async () => new Response("static asset", { status: 200 }),
      );
      const websiteFetch = vi.fn(
        async () => new Response("marketing website", { status: 200 }),
      );

      const worker = new CloudflarePagesWorkerLogic(
        { fetch: assetsFetch },
        { fetch: edgeFetch },
        new Set(["/index.html"]),
        { fetch: websiteFetch },
      );

      const wellKnownPaths = [
        "/.well-known/oauth-authorization-server",
        "/.well-known/oauth-authorization-server/api",
        "/.well-known/oauth-protected-resource",
        "/.well-known/oauth-protected-resource/api/mcp",
      ];

      for (const pathname of wellKnownPaths) {
        const response = await worker.handleRequest(
          new Request(`${HOSTED_ORIGIN}${pathname}`, {
            method: "GET",
          }),
        );
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
          forwardedPath: pathname,
        });
      }

      expect(edgeFetch).toHaveBeenCalledTimes(wellKnownPaths.length);
      expect(assetsFetch).not.toHaveBeenCalled();
      expect(websiteFetch).not.toHaveBeenCalled();
    });
  });

  describe("Route state parsing and authorization endpoint resolution", () => {
    it("returns inactive when mode is not oauth-authorize", () => {
      expect(getOAuthAuthorizeRouteState("")).toEqual({
        type: "inactive",
      });
      expect(getOAuthAuthorizeRouteState("?mode=login")).toEqual({
        type: "inactive",
      });
    });

    it("parses valid hosted and self-hosted authorization queries and rejects external resources or unsafe redirect URIs", () => {
      // Hosted valid
      const hostedState = getOAuthAuthorizeRouteState(
        buildValidAuthorizeSearch(),
      );
      expect(hostedState.type).toBe("active");
      if (hostedState.type === "active") {
        expect(hostedState.config.authorizationRequest).toMatchObject({
          client_id: "mcp_client_123",
          redirect_uri: "https://claude.ai/api/mcp/auth_callback",
          response_type: "code",
          code_challenge_method: "S256",
          resource: `${HOSTED_ORIGIN}/api/mcp`,
        });
      }

      // Self-hosted valid (including root-origin resource)
      setRuntimePublicOrigin(SELF_HOSTED_ORIGIN);
      const selfHostedState = getOAuthAuthorizeRouteState(
        buildValidAuthorizeSearch({
          oauthResource: SELF_HOSTED_ORIGIN,
        }),
      );
      expect(selfHostedState.type).toBe("active");

      // External resource pointing at memex.garden while on self-hosted instance is rejected
      const crossOriginState = getOAuthAuthorizeRouteState(
        buildValidAuthorizeSearch({
          oauthResource: `${HOSTED_ORIGIN}/api/mcp`,
        }),
      );
      expect(crossOriginState).toEqual({
        type: "invalid",
        error:
          "This approval link points to a server outside this Memex instance.",
      });

      // Disallowed redirect URI schemes
      expect(
        getOAuthAuthorizeRouteState(
          buildValidAuthorizeSearch({
            oauthResource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
            oauthRedirectUri: "javascript:alert(1)",
          }),
        ),
      ).toEqual({
        type: "invalid",
        error: "Unsupported connector redirect URI.",
      });

      expect(
        getOAuthAuthorizeRouteState(
          buildValidAuthorizeSearch({
            oauthResource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
            oauthRedirectUri: "http://evil.example/callback",
          }),
        ),
      ).toEqual({
        type: "invalid",
        error: "Unsupported connector redirect URI.",
      });

      // Unsupported response_type and PKCE method
      expect(
        getOAuthAuthorizeRouteState(
          buildValidAuthorizeSearch({
            oauthResource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
            oauthResponseType: "token",
          }),
        ),
      ).toEqual({
        type: "invalid",
        error: "Unsupported connector response type.",
      });

      expect(
        getOAuthAuthorizeRouteState(
          buildValidAuthorizeSearch({
            oauthResource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
            oauthCodeChallengeMethod: "plain",
          }),
        ),
      ).toEqual({
        type: "invalid",
        error: "Unsupported connector PKCE method.",
      });
    });

    it("resolves complete, client lookup, and deny endpoints cleanly across hosted, self-hosted, root-origin, omitted, and localhost resources", () => {
      // Hosted /api/mcp
      setRuntimePublicOrigin(HOSTED_ORIGIN);
      expect(
        resolveOAuthAuthorizationCompleteUrl(`${HOSTED_ORIGIN}/api/mcp`),
      ).toBe(`${HOSTED_ORIGIN}/api/oauth/authorize/complete`);
      expect(
        resolveOAuthAuthorizationClientUrl(`${HOSTED_ORIGIN}/api/mcp`),
      ).toBe(`${HOSTED_ORIGIN}/api/oauth/authorize/client`);

      // Hosted root-origin resource (e.g. ChatGPT omitted resource) MUST route under /api/oauth/authorize/*
      expect(resolveOAuthAuthorizationCompleteUrl(HOSTED_ORIGIN)).toBe(
        `${HOSTED_ORIGIN}/api/oauth/authorize/complete`,
      );
      expect(resolveOAuthAuthorizationClientUrl(`${HOSTED_ORIGIN}/`)).toBe(
        `${HOSTED_ORIGIN}/api/oauth/authorize/client`,
      );

      // Omitted resource falls back to deployment functions URL
      expect(resolveOAuthAuthorizationCompleteUrl(undefined)).toBe(
        `${HOSTED_ORIGIN}/api/v1/functions/mcp-server/oauth/authorize/complete`,
      );
      expect(resolveOAuthAuthorizationClientUrl(undefined)).toBe(
        `${HOSTED_ORIGIN}/api/v1/functions/mcp-server/oauth/authorize/client`,
      );

      // Self-hosted root-origin and /api/mcp
      setRuntimePublicOrigin(SELF_HOSTED_ORIGIN);
      expect(resolveOAuthAuthorizationCompleteUrl(SELF_HOSTED_ORIGIN)).toBe(
        `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`,
      );
      expect(
        resolveOAuthAuthorizationClientUrl(`${SELF_HOSTED_ORIGIN}/api/mcp`),
      ).toBe(`${SELF_HOSTED_ORIGIN}/api/oauth/authorize/client`);

      const denyUrl = new URL(
        resolveOAuthAuthorizationDenyUrl({
          client_id: "client-xyz",
          redirect_uri: "https://claude.ai/api/mcp/auth_callback",
          response_type: "code",
          state: "deny-state-1",
          code_challenge: VALID_CODE_CHALLENGE,
          code_challenge_method: "S256",
          resource: SELF_HOSTED_ORIGIN,
        }),
      );
      expect(`${denyUrl.origin}${denyUrl.pathname}`).toBe(
        `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/deny`,
      );
      expect(denyUrl.searchParams.get("client_id")).toBe("client-xyz");
      expect(denyUrl.searchParams.get("redirect_uri")).toBe(
        "https://claude.ai/api/mcp/auth_callback",
      );
      expect(denyUrl.searchParams.get("state")).toBe("deny-state-1");

      // Local Supabase development server
      setRuntimePublicOrigin("http://localhost:54321");
      expect(
        resolveOAuthAuthorizationCompleteUrl(
          "http://localhost:54321/api/v1/functions/mcp-server",
        ),
      ).toBe("http://localhost:8787/oauth/authorize/complete");
      expect(
        resolveOAuthAuthorizationClientUrl(
          "http://localhost:54321/api/v1/functions/mcp-server",
        ),
      ).toBe("http://localhost:8787/oauth/authorize/client");
    });
  });

  describe("Provider icon resolution", () => {
    it("matches known providers by client name or redirect URI and falls back to the MCP logo", () => {
      expect(
        resolveConnectorProviderIcon(
          "Claude",
          "https://claude.ai/api/mcp/auth_callback",
        ),
      ).toEqual({ icon: "claude", originalImage: true });

      expect(
        resolveConnectorProviderIcon(
          "ChatGPT",
          "https://chatgpt.com/connector_platform_oauth_redirect",
        ),
      ).toEqual({ icon: "appChatgpt", originalImage: false });

      expect(
        resolveConnectorProviderIcon(
          "Grok",
          "https://grok.com/connectors/callback",
        ),
      ).toEqual({ icon: "grok", originalImage: false });

      expect(
        resolveConnectorProviderIcon(
          "Custom Connector",
          "https://claude.ai/api/mcp/auth_callback",
        ),
      ).toEqual({ icon: "claude", originalImage: true });

      expect(
        resolveConnectorProviderIcon(
          "Unknown Local Client",
          "http://127.0.0.1:4321/callback",
        ),
      ).toEqual({ icon: "mcp", originalImage: false });
    });
  });
});
