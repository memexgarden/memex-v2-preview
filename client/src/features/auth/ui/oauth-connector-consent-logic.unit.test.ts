import { describe, expect, it, vi } from "vitest";
import { OAuthRelayService } from "../services/oauth-relay-service";
import type { OAuthAuthorizationRequest } from "../services/types";
import { OAuthConnectorConsentLogic } from "./oauth-connector-consent-logic";
import {
  resolveOAuthAuthorizationClientUrl,
  resolveOAuthAuthorizationCompleteUrl,
  resolveOAuthAuthorizationDenyUrl,
} from "./oauth-connector-consent";
import {
  HOSTED_ORIGIN,
  useHostedRuntimeConfig,
  VALID_CODE_CHALLENGE,
} from "./test-oauth-connector-consent";

describe("OAuthConnectorConsentLogic + OAuthRelayService", () => {
  useHostedRuntimeConfig();

  const baseAuthRequest: OAuthAuthorizationRequest = {
    client_id: "mcp_client_verified",
    redirect_uri: "https://claude.ai/api/mcp/auth_callback",
    response_type: "code",
    state: "consent-state-99",
    scope: "api:read api:write",
    code_challenge: VALID_CODE_CHALLENGE,
    code_challenge_method: "S256",
    resource: `${HOSTED_ORIGIN}/api/mcp`,
  };

  it("verifies the real client_name from the server on initialize, approves with a fresh session token, and redirects to redirectTo", async () => {
    const requests: Array<{
      url: string;
      method: string;
      authHeader: string | null;
      body: string | null;
    }> = [];

    const fakeFetch: typeof globalThis.fetch = async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const headers = new Headers(init?.headers);
      requests.push({
        url,
        method: init?.method ?? "GET",
        authHeader: headers.get("authorization"),
        body: typeof init?.body === "string" ? init.body : null,
      });

      if (url.includes("/oauth/authorize/client")) {
        return new Response(
          JSON.stringify({
            client_name: "Verified Server Client Name",
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }

      if (url.includes("/oauth/authorize/complete")) {
        return new Response(
          JSON.stringify({
            redirectTo:
              "https://claude.ai/api/mcp/auth_callback?code=auth-code-123&state=consent-state-99",
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }

      return new Response("Not Found", { status: 404 });
    };

    const refreshIdToken = vi.fn(async () => ({
      accessToken: "fresh-session-jwt",
    }));
    const assignLocation = vi.fn();
    const emitDetached = vi.fn();

    const logic = new OAuthConnectorConsentLogic({
      auth: { refreshIdToken } as never,
      errorHandling: { events: { emitDetached } } as never,
      initialInputs: {
        oauthRelay: new OAuthRelayService({ fetch: fakeFetch }),
        endpoint: resolveOAuthAuthorizationCompleteUrl(
          baseAuthRequest.resource,
        ),
        clientLookupEndpoint: resolveOAuthAuthorizationClientUrl(
          baseAuthRequest.resource,
        ),
        authorizationRequest: baseAuthRequest,
        accessDeniedRedirectUrl:
          resolveOAuthAuthorizationDenyUrl(baseAuthRequest),
        assignLocation,
      },
    });

    await logic.initialize();

    // Server-verified name is stored (never trusting query-string spoof)
    expect(logic.state.verifyClientState).toBe("success");
    expect(logic.state.verifiedClientName).toBe("Verified Server Client Name");
    expect(requests).toHaveLength(1);
    const lookupUrl = new URL(requests[0].url);
    expect(`${lookupUrl.origin}${lookupUrl.pathname}`).toBe(
      `${HOSTED_ORIGIN}/api/oauth/authorize/client`,
    );
    expect(lookupUrl.searchParams.get("client_id")).toBe(
      baseAuthRequest.client_id,
    );
    expect(lookupUrl.searchParams.get("redirect_uri")).toBe(
      baseAuthRequest.redirect_uri,
    );

    // Approve sends POST /api/oauth/authorize/complete with fresh Bearer token
    await logic.authorize();

    expect(refreshIdToken).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(2);
    expect(requests[1].method).toBe("POST");
    expect(requests[1].url).toBe(
      `${HOSTED_ORIGIN}/api/oauth/authorize/complete`,
    );
    expect(requests[1].authHeader).toBe("Bearer fresh-session-jwt");
    expect(JSON.parse(requests[1].body ?? "{}")).toEqual({
      authorizationRequest: baseAuthRequest,
    });
    expect(assignLocation).toHaveBeenCalledWith(
      "https://claude.ai/api/mcp/auth_callback?code=auth-code-123&state=consent-state-99",
    );
    expect(emitDetached).not.toHaveBeenCalled();

    logic.cleanup();
  });

  it("blocks authorize when client verification fails and routes cancel through the server-validated deny URL", async () => {
    const fakeFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "invalid_client" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        }),
    );
    const refreshIdToken = vi.fn(async () => ({
      accessToken: "should-not-be-called",
    }));
    const assignLocation = vi.fn();
    const denyUrl = resolveOAuthAuthorizationDenyUrl(baseAuthRequest);

    const logic = new OAuthConnectorConsentLogic({
      auth: { refreshIdToken } as never,
      initialInputs: {
        oauthRelay: new OAuthRelayService({ fetch: fakeFetch }),
        endpoint: resolveOAuthAuthorizationCompleteUrl(
          baseAuthRequest.resource,
        ),
        clientLookupEndpoint: resolveOAuthAuthorizationClientUrl(
          baseAuthRequest.resource,
        ),
        authorizationRequest: baseAuthRequest,
        accessDeniedRedirectUrl: denyUrl,
        assignLocation,
      },
    });

    await logic.initialize();

    expect(logic.state.verifyClientState).toBe("error");
    expect(logic.state.verifiedClientName).toBeNull();
    expect(logic.state.verifyClientError).toBe(
      "This connector request is invalid or no longer registered.",
    );

    // Attempting to approve while client verification failed is blocked
    await logic.authorize();
    expect(refreshIdToken).not.toHaveBeenCalled();
    expect(fakeFetch).toHaveBeenCalledTimes(1);
    expect(assignLocation).not.toHaveBeenCalled();

    // Cancel navigates through the server-validated /oauth/authorize/deny endpoint
    logic.cancel();
    expect(assignLocation).toHaveBeenCalledWith(denyUrl);
    expect(new URL(denyUrl).pathname).toBe("/api/oauth/authorize/deny");

    logic.cleanup();
  });

  it("captures authorization failures via errorHandling.events.emitDetached and surfaces the server error", async () => {
    const fakeFetch: typeof globalThis.fetch = async (input) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.includes("/oauth/authorize/client")) {
        return new Response(JSON.stringify({ client_name: "Claude" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          error: "invalid_scope",
          error_description: "Unsupported scope requested.",
        }),
        {
          status: 400,
          headers: { "content-type": "application/json" },
        },
      );
    };

    const assignLocation = vi.fn();
    const emitDetached = vi.fn();

    const logic = new OAuthConnectorConsentLogic({
      auth: {
        refreshIdToken: async () => ({
          accessToken: "session-jwt",
        }),
      } as never,
      errorHandling: { events: { emitDetached } } as never,
      initialInputs: {
        oauthRelay: new OAuthRelayService({ fetch: fakeFetch }),
        endpoint: resolveOAuthAuthorizationCompleteUrl(
          baseAuthRequest.resource,
        ),
        clientLookupEndpoint: resolveOAuthAuthorizationClientUrl(
          baseAuthRequest.resource,
        ),
        authorizationRequest: baseAuthRequest,
        accessDeniedRedirectUrl:
          resolveOAuthAuthorizationDenyUrl(baseAuthRequest),
        assignLocation,
      },
    });

    await logic.initialize();
    await logic.authorize();

    expect(logic.state.authorizeState).toBe("error");
    expect(logic.state.authorizeError).toBe("Unsupported scope requested.");
    expect(assignLocation).not.toHaveBeenCalled();
    expect(emitDetached).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "captureError",
        options: {
          context: "oauth connector consent",
          errorClass: "red",
        },
      }),
    );

    logic.cleanup();
  });

  it("shows and approves only the client of the present request", async () => {
    const lookups: PromiseWithResolvers<Response>[] = [];
    const oauthRelay = new OAuthRelayService({
      fetch: () => {
        const lookup = Promise.withResolvers<Response>();
        lookups.push(lookup);
        return lookup.promise;
      },
    });
    const initialInputs = {
      oauthRelay,
      endpoint: resolveOAuthAuthorizationCompleteUrl(baseAuthRequest.resource),
      clientLookupEndpoint: resolveOAuthAuthorizationClientUrl(
        baseAuthRequest.resource,
      ),
      authorizationRequest: baseAuthRequest,
      accessDeniedRedirectUrl:
        resolveOAuthAuthorizationDenyUrl(baseAuthRequest),
      assignLocation: vi.fn(),
    };
    const logic = new OAuthConnectorConsentLogic({
      auth: {} as never,
      initialInputs,
    });
    const start = logic.initialize();
    await vi.waitFor(() => expect(lookups).toHaveLength(1));
    logic.receiveInputs({
      ...initialInputs,
      authorizationRequest: { ...baseAuthRequest, client_id: "mcp_client_2" },
    });
    lookups[0].resolve(Response.json({ client_name: "First client" }));
    await vi.waitFor(() => expect(lookups).toHaveLength(2));
    expect(logic.state.verifiedClientName).toBeNull();
    expect(logic.state.verifyClientState).toBe("running");
    lookups[1].resolve(Response.json({ client_name: "Second client" }));
    await start;
    await vi.waitFor(() =>
      expect(logic.state).toMatchObject({
        verifyClientState: "success",
        verifiedClientName: "Second client",
      }),
    );
    await logic.cleanup();
  });

  it.each([
    { answer: "grant", status: 200, body: { redirectTo: "https://claude.ai" } },
    { answer: "refusal", status: 400, body: { error: "invalid_scope" } },
  ])(
    "finishes an approval after the page closes: $answer",
    async ({ status, body }) => {
      const session = Promise.withResolvers<{ accessToken: string }>();
      const paths: string[] = [];
      const assignLocation = vi.fn();
      const emitDetached = vi.fn();
      const logic = new OAuthConnectorConsentLogic({
        auth: { refreshIdToken: () => session.promise } as never,
        errorHandling: { events: { emitDetached } } as never,
        initialInputs: {
          oauthRelay: new OAuthRelayService({
            fetch: async (input) => {
              const { pathname } = new URL(new Request(input).url);
              paths.push(pathname);
              return pathname.endsWith("/client")
                ? Response.json({ client_name: "Claude" })
                : Response.json(body, { status });
            },
          }),
          endpoint: resolveOAuthAuthorizationCompleteUrl(
            baseAuthRequest.resource,
          ),
          clientLookupEndpoint: resolveOAuthAuthorizationClientUrl(
            baseAuthRequest.resource,
          ),
          authorizationRequest: baseAuthRequest,
          accessDeniedRedirectUrl:
            resolveOAuthAuthorizationDenyUrl(baseAuthRequest),
          assignLocation,
        },
      });
      await logic.initialize();
      const approval = logic.authorize();
      await logic.cleanup();
      session.resolve({ accessToken: "session-jwt" });
      await approval;

      expect(paths).toEqual([
        "/api/oauth/authorize/client",
        "/api/oauth/authorize/complete",
      ]);
      expect(assignLocation).not.toHaveBeenCalled();
      expect(emitDetached).toHaveBeenCalledTimes(status === 200 ? 0 : 1);
    },
  );
});
