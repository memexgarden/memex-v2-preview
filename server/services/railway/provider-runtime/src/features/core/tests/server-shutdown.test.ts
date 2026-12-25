import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import type { CreateConnectionParams } from "../../provider-state/types";
import { RuntimeEncryption } from "../utils/encryption";
import { stopProviderRuntime } from "../live/stop-provider-runtime";
import { runRuntimeEffect } from "../utils/runtime-scope";
import {
  claudeLogin,
  createHold,
  ENCRYPTION_KEY,
  openTestRuntime,
} from "./test-shutdown-runtime";

const encryption = new RuntimeEncryption(ENCRYPTION_KEY);
const refreshSave = createHold(({ url }) =>
  url.endsWith("/rpc/update_ai_runtime_subscription_auth"),
);
const loginSave = createHold(
  ({ url, method }) =>
    method === "POST" &&
    new URL(url).pathname.endsWith("/ai_runtime_connections"),
);

let opened: Awaited<ReturnType<typeof openTestRuntime>>;
let userId: string;

const storedCredentials = async () => {
  const rows = await opened.database.query<{ ciphertext: string; iv: string }>(
    "select credential_ciphertext as ciphertext, credential_iv as iv from public.ai_runtime_connections where user_id = $1 order by created_at",
    [userId],
  );
  return rows.map((row) => {
    const [file] = JSON.parse(encryption.decryptText(row)).files;
    return JSON.parse(Buffer.from(file.content, "base64").toString())
      .claudeAiOauth.refreshToken;
  });
};

beforeAll(async () => {
  opened = await openTestRuntime({
    onRequest: async (request) => {
      await refreshSave.pass(request);
      await loginSave.pass(request);
    },
  });
  userId = await opened.database.createUser();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await runRuntimeEffect(
    new AiRuntimeStorage({
      db: opened.database.db,
      encryption,
    }).createConnection({
      userId,
      provider: "claude",
      authMode: "subscription",
      displayName: "Claude",
      credential: JSON.stringify({
        version: 1,
        files: [
          {
            path: ".credentials.json",
            content: Buffer.from(claudeLogin("used")).toString("base64"),
          },
        ],
      }),
      capabilities: {} as CreateConnectionParams["capabilities"],
    }),
  );
}, 120_000);

afterAll(async () => {
  vi.restoreAllMocks();
  await opened?.close();
});

it("ends only after a renewed credential and a finished login are saved", async () => {
  const { runtime, processScope } = opened;
  runtime.subscriptionKeepAlive.start();
  await refreshSave.reached;
  await runRuntimeEffect(
    runtime.subscriptionAuth.start({
      userId,
      provider: "claude",
      displayName: "Claude",
    }),
  );
  await loginSave.reached;
  const stopped = vi.fn();
  void runRuntimeEffect(
    stopProviderRuntime({
      runtime,
      server: createServer(),
      pendingRequests: new Set(),
      processScope,
    }),
  ).then(stopped);

  await delay(300);
  expect(stopped).not.toHaveBeenCalled();
  refreshSave.release();
  await expect.poll(storedCredentials).toEqual(["renewed"]);
  await delay(300);
  expect(stopped).not.toHaveBeenCalled();
  loginSave.release();
  await expect.poll(() => stopped.mock.calls.length).toBe(1);
  expect(await storedCredentials()).toEqual(["renewed", "login"]);
}, 30_000);
