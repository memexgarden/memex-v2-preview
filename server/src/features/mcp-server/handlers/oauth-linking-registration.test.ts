import { beforeAll, describe, expect, it } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import {
  clearMcpOAuthEnvForEachTest,
  SELF_HOSTED_ORIGIN,
  createTestHarness,
  registerClient,
} from "./test-oauth-linking-harness";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

describe("MCP OAuth 2.1 linking flows (black-box)", () => {
  clearMcpOAuthEnvForEachTest();

  describe("Workflow 2: Dynamic Client Registration (RFC 7591)", () => {
    it("registers HTTPS, loopback, and custom-scheme clients and tolerates empty optional metadata strings", async () => {
      const { dispatchSelfHostedGateway } = createTestHarness({
        db: backend.serviceClient,
      });

      const httpsClient = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "Claude",
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        },
      );
      expect(httpsClient.response.status).toBe(201);
      expect(httpsClient.payload.client_id).toEqual(expect.any(String));
      expect(httpsClient.payload.client_name).toBe("Claude");

      const loopbackClient = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "Codex CLI",
          redirect_uris: ["http://127.0.0.1:43123/callback"],
        },
      );
      expect(loopbackClient.response.status).toBe(201);

      const customSchemeClient = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "Cursor Desktop",
          redirect_uris: ["cursor://anysphere.cursor-retrieval/oauth/callback"],
        },
      );
      expect(customSchemeClient.response.status).toBe(201);

      const emptyOptionalFieldsClient = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "",
          client_uri: "",
          logo_uri: "   ",
          software_id: "",
          software_version: "",
          redirect_uris: [
            "https://chatgpt.com/connector_platform_oauth_redirect",
          ],
        },
      );
      expect(emptyOptionalFieldsClient.response.status).toBe(201);
      expect(emptyOptionalFieldsClient.payload.client_name).toBe(
        "Memex API client",
      );
    });

    it("returns RFC 7591 400 errors (never 500) for malformed JSON, unsupported auth methods, and disallowed redirect URIs", async () => {
      const { dispatchSelfHostedGateway } = createTestHarness({
        db: backend.serviceClient,
      });

      const malformedJson = await dispatchSelfHostedGateway(
        new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/register`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: '{"broken":',
        }),
      );
      expect(malformedJson.status).toBe(400);
      expect(await malformedJson.json()).toMatchObject({
        error: "invalid_client_metadata",
      });

      const unsupportedAuthMethod = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "Confidential Client",
          redirect_uris: ["https://example.com/callback"],
          token_endpoint_auth_method: "client_secret_post",
        },
      );
      expect(unsupportedAuthMethod.response.status).toBe(400);
      expect(unsupportedAuthMethod.payload.error).toBe(
        "invalid_client_metadata",
      );

      const javascriptRedirect = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "XSS Client",
          redirect_uris: ["javascript:alert(1)"],
        },
      );
      expect(javascriptRedirect.response.status).toBe(400);
      expect(javascriptRedirect.payload.error).toBe("invalid_redirect_uri");

      const nonLoopbackHttpRedirect = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "Plain HTTP Client",
          redirect_uris: ["http://evil.example/callback"],
        },
      );
      expect(nonLoopbackHttpRedirect.response.status).toBe(400);
      expect(nonLoopbackHttpRedirect.payload.error).toBe(
        "invalid_redirect_uri",
      );

      const missingRedirects = await registerClient(
        dispatchSelfHostedGateway,
        SELF_HOSTED_ORIGIN,
        {
          client_name: "Missing Redirects",
          redirect_uris: [],
        },
      );
      expect(missingRedirects.response.status).toBe(400);
      expect(missingRedirects.payload.error).toBe("invalid_redirect_uri");
    });
  });
});
