import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { readClaudeOAuthCredential } from "../../core/utils/native-home-bundle";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import type { ProcessExecutor } from "../../provider-execution/types";
import { IncompleteSubscriptionCredentialError } from "../../provider-state/types";
import { SubscriptionTokenRefreshService } from "./subscription-token-refresh-service";

const authFile = (accessToken: string) =>
  JSON.stringify({
    tokens: { access_token: accessToken, refresh_token: "refresh" },
  });
const bundle = (content: string, path = "auth.json") =>
  JSON.stringify({
    version: 1,
    files: [{ path, content: Buffer.from(content).toString("base64") }],
  });

function createService(written: string) {
  const homes: string[] = [];
  let cancelled = 0;
  const processes = {
    start: async ({ cwd }: { cwd: string }) => {
      homes.push(cwd);
      await writeFile(join(cwd, "auth.json"), written);
      return {
        output: (async function* () {
          for (const frame of [
            { id: "refresh-initialize", result: {} },
            { id: "refresh-account", result: { account: { type: "chatgpt" } } },
          ])
            yield { channel: "stdout", line: JSON.stringify(frame) };
        })(),
        write: () => {},
        cancel: () => {
          cancelled += 1;
        },
        wait: async () => ({ code: 0 }),
      };
    },
  } as unknown as ProcessExecutor;
  return {
    refresh: () =>
      runRuntimeEffect(
        new SubscriptionTokenRefreshService({
          processes,
          codexCommand: "codex",
        }).refresh({ provider: "codex", credential: bundle(authFile("old")) }),
      ),
    ended: () => ({ cancelled, homeExists: homes.map(existsSync) }),
  };
}

test("returns the credential that Codex wrote and removes its home", async () => {
  const { refresh, ended } = createService(authFile("new"));
  expect(JSON.parse(await refresh())).toEqual(
    JSON.parse(bundle(authFile("new"))),
  );
  expect(ended()).toEqual({ cancelled: 1, homeExists: [false] });
});

test("reports an incomplete Codex file and removes its home", async () => {
  const { refresh, ended } = createService(authFile("new").slice(0, 30));
  await expect(refresh()).rejects.toThrow(
    IncompleteSubscriptionCredentialError,
  );
  expect(ended()).toEqual({ cancelled: 1, homeExists: [false] });
});

function refreshClaude(response: Response) {
  const credential = bundle(
    JSON.stringify({
      claudeAiOauth: {
        accessToken: "old",
        refreshToken: "old-refresh",
        expiresAt: 1,
      },
    }),
    ".credentials.json",
  );
  return runRuntimeEffect(
    new SubscriptionTokenRefreshService({
      fetch: async () => response,
    }).refresh({ provider: "claude", credential }),
  );
}

test("puts the new Claude tokens in the credential", async () => {
  const refreshed = await refreshClaude(
    Response.json({
      access_token: "new",
      refresh_token: "new-refresh",
      expires_in: 3600,
    }),
  );
  expect(readClaudeOAuthCredential(refreshed)).toMatchObject({
    accessToken: "new",
    refreshToken: "new-refresh",
  });
});

test.each([
  {
    name: "a refused Claude refresh",
    response: () =>
      Response.json(
        { error: "invalid_grant", error_description: "Expired" },
        { status: 400 },
      ),
    message:
      "Claude OAuth token refresh failed (HTTP 400: invalid_grant - Expired)",
  },
  {
    name: "a Claude answer without a token",
    response: () => Response.json({ expires_in: 3600 }),
    message:
      "Claude OAuth token refresh returned an invalid credential payload",
  },
])("reports $name", async ({ response, message }) => {
  await expect(refreshClaude(response())).rejects.toThrow(message);
});
