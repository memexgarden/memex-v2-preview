import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MEMEX_PUBLIC_ENDPOINT_PATHS } from "@app/common/features/core/utils/public-endpoints";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { createProviderRuntime } from "../live/create-provider-runtime";
import { createRuntimeScope } from "../utils/runtime-scope";

/** The key with which the stored request of a test encrypts its credential. */
export const ENCRYPTION_KEY = "stored-execution-test";

/** The content of the file in which Claude keeps a login. */
export const claudeLogin = (refreshToken: string) =>
  JSON.stringify({
    claudeAiOauth: { accessToken: "access", refreshToken, expiresAt: 1 },
  });

/** A request that waits until the test lets it reach the database. */
export function createHold(isHeld: (request: Request) => boolean) {
  const reached = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  return {
    reached: reached.promise,
    release: () => released.resolve(),
    pass: async (request: Request) => {
      if (!isHeld(request)) return;
      reached.resolve();
      await released.promise;
    },
  };
}

/** The real runtime with a database of its own and test provider commands. */
export async function openTestRuntime(params: {
  /** Holds or answers a request before it reaches the database. */
  onRequest: (request: Request) => Promise<Response | void>;
  /** The script of the Codex command. */
  codex?: string;
}) {
  const database = await openIsolatedDatabase();
  const directory = await mkdtemp(join(tmpdir(), "provider-runtime-shutdown-"));
  const processScope = createRuntimeScope();
  // Stands in for the login command of the provider, which ends at once.
  const loginCommand = join(directory, "login.sh");
  const codexCommand = join(directory, "codex.cjs");
  await writeFile(
    loginCommand,
    `#!/bin/sh\necho '${claudeLogin("login")}' > "$CLAUDE_CONFIG_DIR/.credentials.json"\n`,
    { mode: 0o755 },
  );
  await writeFile(
    codexCommand,
    `#!${process.execPath}\n${params.codex ?? ""}`,
    { mode: 0o755 },
  );

  /** The gateway gives the paths and the key of the database library back. */
  async function answerRequest(
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === "platform.claude.com") {
      return Response.json({
        access_token: "access",
        refresh_token: "renewed",
        expires_in: 3_600,
      });
    }
    if (url.origin !== database.origin)
      return new Response(null, { status: 404 });
    url.pathname = url.pathname.replace(
      MEMEX_PUBLIC_ENDPOINT_PATHS.rest,
      "/rest/v1",
    );
    const request = new Request(url, init);
    request.headers.set("apikey", database.secretKey);
    const answer = await params.onRequest(request);
    if (answer) return answer;
    if (url.pathname.startsWith(MEMEX_PUBLIC_ENDPOINT_PATHS.functions)) {
      return Response.json({});
    }
    return database.answer(request);
  }

  const runtime = createProviderRuntime(
    {
      port: 0,
      idleSleepMinutes: null,
      allowedOrigins: [],
      internalServiceToken: "service-token",
      apiUrl: database.origin,
      authOrigin: "http://auth.test",
      storageKey: "storage-key",
      authCallbackUrl: "http://app.test/callback",
      additionalAuthCallbackUrls: [],
      publishableKey: "publishable-key",
      serviceRoleKey: database.secretKey,
      authKey: "auth-key",
      encryptionKey: ENCRYPTION_KEY,
      stateRoot: join(directory, "state"),
      authRoot: join(directory, "auth"),
      workspaceRoot: join(directory, "workspaces"),
      codexCommand,
      openRouterBaseUrl: "http://127.0.0.1:9",
      claudeCommand: loginCommand,
      grokCommand: "unused",
      museCommand: "unused",
      kimiCommand: "unused",
      qwenCommand: "unused",
      memexMcpUrl: "http://mcp.test",
      maxConcurrentSummariesPerUser: 1,
      maxConcurrentExecutionsPerUser: 1,
      maxConcurrentExecutions: 1,
      chatgptLogin: null,
      claudeLogin: null,
      grokLogin: null,
    },
    { processScope, fetch: answerRequest },
  );
  return {
    database,
    directory,
    processScope,
    runtime,
    async close() {
      await rm(directory, { recursive: true, force: true, maxRetries: 5 });
      await database.close();
    },
  };
}
