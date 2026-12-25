import { beforeAll, expect, it } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { AuthAdminService } from "../../auth/services/auth-admin-service";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { failRequests } from "../../core/tests/failing-request";
import { createTestBackendServices } from "../../core/tests/test-services";
import { mcpServer } from "./index";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
  Object.assign(process.env, {
    MEMEX_AUTH_KEY: backend.stack.serviceRoleKey,
    MEMEX_ANON_KEY: backend.stack.publishableKey,
  });
  return () => backend.close();
});

/** Approves a connector. `authFetch` carries the check of the session. */
function approve(accessToken: string, authFetch: typeof fetch = fetch) {
  const services = createTestBackendServices();
  services.authAdmin = new AuthAdminService({ fetch: authFetch });
  const request = new Request(
    `${backend.stack.baseUrl}/api/oauth/authorize/complete`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
      body: "{}",
    },
  );
  return mcpServer(undefined, {
    ...setupDatabaseDeps({ services }),
    userId: null,
    request,
    getApiUrl: () => backend.stack.apiUrl,
  });
}

it("tells a refused session from a session check that fails", async () => {
  const { accessToken } = await backend.createUser();

  // The session is good, so the answer is about the empty request.
  const accepted = await approve(accessToken);
  expect(accepted.status).toBe(400);
  expect(await accepted.json()).toMatchObject({ error: "invalid_request" });

  const refused = await approve("not-a-session");
  expect(refused.status).toBe(401);
  expect(await refused.json()).toMatchObject({ error: "access_denied" });

  await withExpectedConsoleCalls({
    expectations: [
      {
        method: "error",
        messageIncludes: "Session verification failed",
        minCalls: 2,
        maxCalls: 2,
      },
    ],
    run: async () => {
      const outages: Array<typeof fetch> = [
        failRequests(({ url }) => url.endsWith("/user")),
        // Nothing listens on this port.
        (_url, init) => fetch("http://127.0.0.1:1", init),
      ];
      for (const authFetch of outages) {
        const unknown = await approve(accessToken, authFetch);
        expect(unknown.status).toBe(503);
        expect(await unknown.json()).toEqual({
          error: "temporarily_unavailable",
          error_description:
            "Memex could not check your session. Try again in a moment.",
        });
      }
    },
  });
});
