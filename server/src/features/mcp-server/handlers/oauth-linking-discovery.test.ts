import { describe, expect, it } from "vitest";
import { fetchPublicGatewayRequest } from "../../../../services/cloudflare/edge-router/src/index";
import { extractResourceMetadataUrl } from "./oauth-linking-test-helpers";
import {
  clearMcpOAuthEnvForEachTest,
  HOSTED_ORIGIN,
  SELF_HOSTED_ORIGIN,
  createHostedEdgeEnv,
  createPkcePair,
  createTestHarness,
  registerClient,
} from "./test-oauth-linking-harness";

describe("MCP OAuth 2.1 linking flows (black-box)", () => {
  clearMcpOAuthEnvForEachTest();

  describe("Workflow 1: Discovery & Gateway Routing (Hosted & Self-Hosted)", () => {
    const wellKnownPaths = [
      "/.well-known/oauth-authorization-server",
      "/.well-known/oauth-authorization-server/",
      "/.well-known/oauth-authorization-server/api",
      "/.well-known/oauth-authorization-server/api/",
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/",
      "/.well-known/oauth-protected-resource/api/mcp",
      "/.well-known/oauth-protected-resource/api/mcp/",
    ];

    it("routes all RFC 8414 & RFC 9728 well-known paths across hosted web-static-assets and edge-router for GET, HEAD, and OPTIONS", async () => {
      const { dispatchHostedGateway } = createTestHarness();

      for (const pathname of wellKnownPaths) {
        for (const method of ["GET", "HEAD", "OPTIONS"] as const) {
          const { response, hitStaticAssets, hitEdgeRouter } =
            await dispatchHostedGateway(
              new Request(`${HOSTED_ORIGIN}${pathname}`, {
                method,
              }),
            );

          expect(hitStaticAssets).toBe(false);
          expect(hitEdgeRouter).toBe(true);

          if (method === "OPTIONS") {
            expect(response.status).toBe(204);
          } else {
            expect(response.status).toBe(200);
          }

          if (method === "GET") {
            const body = (await response.json()) as Record<string, unknown>;
            if (pathname.includes("oauth-authorization-server")) {
              expect(body.issuer).toBe(`${HOSTED_ORIGIN}/api`);
              expect(body.authorization_endpoint).toBe(
                `${HOSTED_ORIGIN}/api/oauth/authorize`,
              );
              expect(body.token_endpoint).toBe(
                `${HOSTED_ORIGIN}/api/oauth/token`,
              );
              expect(body.revocation_endpoint).toBe(
                `${HOSTED_ORIGIN}/api/oauth/revoke`,
              );
              expect(body.registration_endpoint).toBe(
                `${HOSTED_ORIGIN}/api/oauth/register`,
              );
            } else if (pathname.includes("/api/mcp")) {
              expect(body.resource).toBe(`${HOSTED_ORIGIN}/api/mcp`);
              expect(body.authorization_servers).toEqual([
                `${HOSTED_ORIGIN}/api`,
              ]);
            } else {
              expect(body.resource).toBe(HOSTED_ORIGIN);
              expect(body.authorization_servers).toEqual([
                `${HOSTED_ORIGIN}/api`,
              ]);
            }
          }
        }
      }

      // POST to well-known on edge-router is not matched (404)
      const postEdgeResponse = await fetchPublicGatewayRequest(
        new Request(`${HOSTED_ORIGIN}/.well-known/oauth-authorization-server`, {
          method: "POST",
        }),
        createHostedEdgeEnv(),
      );
      expect(postEdgeResponse.status).toBe(404);
    });

    it("advertises a fetchable resource_metadata URL in 401 WWW-Authenticate on unauthenticated /api/mcp for hosted and self-hosted", async () => {
      const { dispatchHostedGateway, dispatchSelfHostedGateway } =
        createTestHarness();

      // Hosted
      const hostedChallenge = await dispatchHostedGateway(
        new Request(`${HOSTED_ORIGIN}/api/mcp`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "ping",
          }),
        }),
      );
      expect(hostedChallenge.response.status).toBe(401);
      const hostedMetadataUrl = extractResourceMetadataUrl(
        hostedChallenge.response.headers.get("www-authenticate"),
      );
      expect(hostedMetadataUrl).toBe(
        `${HOSTED_ORIGIN}/api/.well-known/oauth-protected-resource/mcp`,
      );

      const hostedMetadata = await dispatchHostedGateway(
        new Request(hostedMetadataUrl, { method: "GET" }),
      );
      expect(hostedMetadata.response.status).toBe(200);
      expect(await hostedMetadata.response.json()).toMatchObject({
        resource: `${HOSTED_ORIGIN}/api/mcp`,
        authorization_servers: [`${HOSTED_ORIGIN}/api`],
      });

      // Self-hosted
      const selfHostedChallenge = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/mcp`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "ping",
          }),
        }),
      );
      expect(selfHostedChallenge.status).toBe(401);
      const selfHostedMetadataUrl = extractResourceMetadataUrl(
        selfHostedChallenge.headers.get("www-authenticate"),
      );
      expect(selfHostedMetadataUrl).toBe(
        `${SELF_HOSTED_ORIGIN}/api/.well-known/oauth-protected-resource/mcp`,
      );

      const selfHostedMetadata = await dispatchSelfHostedGateway(
        new Request(selfHostedMetadataUrl, { method: "GET" }),
      );
      expect(selfHostedMetadata.status).toBe(200);
      expect(await selfHostedMetadata.json()).toMatchObject({
        resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
        authorization_servers: [`${SELF_HOSTED_ORIGIN}/api`],
      });
    });

    it("routes all OAuth well-known paths in self-hosted gateway and preserves public origin behind a reverse proxy", async () => {
      const { dispatchSelfHostedGateway, dispatchMcpServer } =
        createTestHarness();

      for (const pathname of wellKnownPaths) {
        const response = await dispatchSelfHostedGateway(
          new Request(`${SELF_HOSTED_ORIGIN}${pathname}`, {
            method: "GET",
          }),
        );
        expect(response.status).toBe(200);
        const body = (await response.json()) as Record<string, unknown>;
        if (pathname.includes("oauth-authorization-server")) {
          expect(body.issuer).toBe(`${SELF_HOSTED_ORIGIN}/api`);
          expect(body.revocation_endpoint).toBe(
            `${SELF_HOSTED_ORIGIN}/api/oauth/revoke`,
          );
        } else if (pathname.includes("/api/mcp")) {
          expect(body.resource).toBe(`${SELF_HOSTED_ORIGIN}/api/mcp`);
        } else {
          expect(body.resource).toBe(SELF_HOSTED_ORIGIN);
        }
      }

      // Reverse-proxied request arriving on internal 127.0.0.1:8787 with comma-separated forwarded headers
      const proxiedDiscovery = await dispatchSelfHostedGateway(
        new Request(
          "http://127.0.0.1:8787/.well-known/oauth-authorization-server",
          {
            method: "GET",
            headers: {
              "x-forwarded-host": "memex.example.com, 127.0.0.1:8787",
              "x-forwarded-proto": "https, http",
            },
          },
        ),
      );
      expect(proxiedDiscovery.status).toBe(200);
      expect(await proxiedDiscovery.json()).toMatchObject({
        issuer: `${SELF_HOSTED_ORIGIN}/api`,
        authorization_endpoint: `${SELF_HOSTED_ORIGIN}/api/oauth/authorize`,
        token_endpoint: `${SELF_HOSTED_ORIGIN}/api/oauth/token`,
        revocation_endpoint: `${SELF_HOSTED_ORIGIN}/api/oauth/revoke`,
      });

      // Register and start authorize behind the reverse proxy -> must redirect to https://memex.example.com/auth (never memex.garden)
      const registered = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "Self-Hosted Reverse Proxy Client",
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        },
      );
      const pkce = createPkcePair();
      const authUrl = new URL(
        "http://127.0.0.1:8787/api/v1/functions/mcp-server/oauth/authorize",
      );
      authUrl.searchParams.set(
        "client_id",
        String(registered.payload.client_id),
      );
      authUrl.searchParams.set(
        "redirect_uri",
        "https://claude.ai/api/mcp/auth_callback",
      );
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("code_challenge", pkce.challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("state", "proxy-state");

      const authorizeResponse = await dispatchMcpServer(
        new Request(authUrl.toString(), {
          method: "GET",
          headers: {
            "x-forwarded-host": "memex.example.com, 127.0.0.1:8787",
            "x-forwarded-proto": "https, http",
            "x-forwarded-path": "/api/oauth/authorize",
          },
        }),
      );
      expect(authorizeResponse.status).toBe(302);
      const redirectLocation = new URL(
        authorizeResponse.headers.get("location") ?? "",
      );
      expect(redirectLocation.origin).toBe(SELF_HOSTED_ORIGIN);
      expect(redirectLocation.pathname).toBe("/auth");
      expect(redirectLocation.searchParams.get("mode")).toBe("oauth-authorize");

      // Direct local functions path resolves /api/v1/functions/mcp-server
      const localMetadata = await dispatchMcpServer(
        new Request(
          "http://127.0.0.1:54321/api/v1/functions/mcp-server/.well-known/oauth-protected-resource/api/v1/functions/mcp-server",
          { method: "GET" },
        ),
      );
      expect(localMetadata.status).toBe(200);
      expect(await localMetadata.json()).toMatchObject({
        resource: "http://127.0.0.1:54321/api/v1/functions/mcp-server",
        authorization_servers: [
          "http://127.0.0.1:54321/api/v1/functions/mcp-server",
        ],
      });
    });
  });
});
