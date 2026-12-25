import { describe, expect, it } from "vitest";
import { fetchPublicGatewayRequest } from "memex-edge-router/worker";
import { extractResourceMetadataUrl } from "./test-oauth-linking-helpers";
import {
  clearMcpOAuthEnvForEachTest,
  HOSTED_ORIGIN,
  SELF_HOSTED_ORIGIN,
  createHostedEdgeEnv,
  createTestHarness,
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

  it("publishes the exact RFC 8414 and RFC 9728 documents", async () => {
    const { dispatchMcpServer } = createTestHarness();
    const read = async (path: string) => {
      const response = await dispatchMcpServer(
        new Request(SELF_HOSTED_ORIGIN + path),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      return response.json();
    };

    expect(await read("/api/.well-known/oauth-authorization-server")).toEqual({
      issuer: `${SELF_HOSTED_ORIGIN}/api`,
      authorization_endpoint: `${SELF_HOSTED_ORIGIN}/api/oauth/authorize`,
      token_endpoint: `${SELF_HOSTED_ORIGIN}/api/oauth/token`,
      revocation_endpoint: `${SELF_HOSTED_ORIGIN}/api/oauth/revoke`,
      revocation_endpoint_auth_methods_supported: ["none"],
      registration_endpoint: `${SELF_HOSTED_ORIGIN}/api/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["api:read", "api:write"],
      service_documentation: "https://docs.memex.garden",
    });
    expect(await read("/api/.well-known/oauth-protected-resource/mcp")).toEqual(
      {
        resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
        authorization_servers: [`${SELF_HOSTED_ORIGIN}/api`],
        scopes_supported: ["api:read", "api:write"],
        bearer_methods_supported: ["header"],
        resource_documentation_uri: "https://docs.memex.garden",
      },
    );
    expect(await read("/.well-known/oauth-protected-resource")).toMatchObject({
      resource: SELF_HOSTED_ORIGIN,
      authorization_servers: [SELF_HOSTED_ORIGIN],
    });
  });

  it("answers wrong methods with 405 and unknown paths with 404", async () => {
    const { dispatchMcpServer } = createTestHarness();
    const status = async (method: string, path: string) =>
      (
        await dispatchMcpServer(
          new Request(SELF_HOSTED_ORIGIN + path, { method }),
        )
      ).status;

    for (const path of ["register", "token", "revoke", "authorize/complete"]) {
      expect(await status("GET", `/api/oauth/${path}`)).toBe(405);
    }
    for (const path of ["authorize", "authorize/deny", "authorize/client"]) {
      expect(await status("POST", `/api/oauth/${path}`)).toBe(405);
    }
    expect(await status("GET", "/api/oauth/unknown")).toBe(404);
  });

  it("points each MCP path at its own protected resource document", async () => {
    const { dispatchMcpServer } = createTestHarness();
    const metadataUrl = async (path: string) =>
      extractResourceMetadataUrl(
        (
          await dispatchMcpServer(new Request(SELF_HOSTED_ORIGIN + path))
        ).headers.get("www-authenticate"),
      );
    const prefix = "/.well-known/oauth-protected-resource";

    expect(await metadataUrl("/mcp")).toBe(
      `${SELF_HOSTED_ORIGIN}${prefix}/mcp`,
    );
    expect(await metadataUrl("/mcp-server")).toBe(
      `${SELF_HOSTED_ORIGIN}${prefix}/mcp-server`,
    );
    expect(await metadataUrl("/api/v1/functions/mcp-server")).toBe(
      `${SELF_HOSTED_ORIGIN}/api${prefix}/api/v1/functions/mcp-server`,
    );
  });
});
