import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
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

test("a shutdown stops the Claude token request", async () => {
  const shutdown = new AbortController();
  const signals: AbortSignal[] = [];
  const refreshed = runRuntimeEffect(
    new SubscriptionTokenRefreshService({
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          const signal = init!.signal!;
          signals.push(signal);
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    }).refresh({
      provider: "claude",
      credential: bundle(
        JSON.stringify({
          claudeAiOauth: {
            accessToken: "old",
            refreshToken: "old-refresh",
            expiresAt: 1,
          },
        }),
        ".credentials.json",
      ),
      signal: shutdown.signal,
    }),
  );
  expect(signals).toHaveLength(1);
  shutdown.abort(new Error("Runtime is shutting down"));
  await expect(refreshed).rejects.toThrow("Runtime is shutting down");
});
