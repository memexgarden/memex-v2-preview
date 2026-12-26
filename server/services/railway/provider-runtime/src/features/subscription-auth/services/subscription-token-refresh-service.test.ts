import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import type { ProcessExecutor } from "../../provider-execution/types";
import { NodeProcessExecutor } from "../../provider-execution/utils/process-executor";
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

/** Stands in for the Codex command. It writes its new login after a pause. */
const SLOW_CODEX = `
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const answer = (id, result) => console.log(JSON.stringify({ id, result }));
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method } = JSON.parse(line);
  if (method === "initialize") answer(id, {});
  if (method !== "account/read") return;
  writeFileSync(process.env.ASKED_FILE, "");
  setTimeout(() => {
    writeFileSync(join(process.env.CODEX_HOME, "auth.json"), process.env.NEW_LOGIN);
    answer(id, { account: { type: "chatgpt" } });
  }, 300);
});`;

test("a shutdown waits for the Codex command that renews a login", async () => {
  const directory = await mkdtemp(join(tmpdir(), "memex-codex-refresh-test-"));
  try {
    const command = join(directory, "codex.cjs");
    const askedFile = join(directory, "asked");
    await writeFile(command, `#!${process.execPath}\n${SLOW_CODEX}`, {
      mode: 0o755,
    });
    const processes = new NodeProcessExecutor({
      ...process.env,
      ASKED_FILE: askedFile,
      NEW_LOGIN: authFile("new"),
    });
    const refreshed = runRuntimeEffect(
      new SubscriptionTokenRefreshService({
        processes,
        codexCommand: command,
      }).refresh({ provider: "codex", credential: bundle(authFile("old")) }),
    );
    await expect
      .poll(() => existsSync(askedFile), { timeout: 4_000 })
      .toBe(true);

    await runRuntimeEffect(processes.shutdown());

    expect(await refreshed).toBe(bundle(authFile("new")));
    expect(processes.hasActiveProcesses()).toBe(false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
