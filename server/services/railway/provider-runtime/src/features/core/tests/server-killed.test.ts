import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ObjectStorageService } from "@app/common/features/object-storage/services/object-storage-service";
import { ObjectStorageNativeStateCheckpointStore } from "../../provider-state/utils/object-storage-state-checkpoint-store";
import type { AiExecution } from "../types";
import { RuntimeEncryption } from "../utils/encryption";
import { runRuntimeEffect } from "../utils/runtime-scope";
import { createStoredRequest } from "../../provider-execution/utils/test-stored-execution";
import { openServerProcesses, PROVIDER_STATE } from "./test-server-process";

/** The key with which the stored request encrypts its credential. */
const ENCRYPTION_KEY = "stored-execution-test";
const QUESTION = "Which RFC defines HTTP 202?";
const STOPPED =
  "The answer stopped because the AI service restarted or lost its connection. Send your message again to continue.";

type Services = Awaited<ReturnType<typeof openServerProcesses>>;
type Service = Awaited<ReturnType<Services["start"]>>;
let services: Services;

beforeAll(async () => {
  services = await openServerProcesses(ENCRYPTION_KEY);
}, 60_000);
afterAll(() => services?.close());

it("answers the next message of a chat after a kill of the service", async () => {
  const { database } = services;
  const { userId, request, storedEvents } = await createStoredRequest(database);
  const send = (service: Service, executionId: string) =>
    service.call("/executions", userId, {
      ...request,
      executionId,
      input: { type: "text", text: QUESTION },
    });
  const read = async (service: Service, executionId: string) => {
    const response = await service.call(`/executions/${executionId}`, userId);
    const { execution } = (await response.json()) as { execution: AiExecution };
    return execution;
  };

  const first = randomUUID();
  const killed = await services.start({ deltas: 5 });
  expect((await send(killed, first)).status).toBe(202);
  await expect
    .poll(async () => (await storedEvents(first)).map(({ type }) => type), {
      timeout: 20_000,
    })
    .toContain("message_delta");
  await killed.kill();

  const service = await services.start();
  const early = await send(service, randomUUID());
  expect(early.status).toBe(400);
  expect(await early.json()).toEqual({
    error:
      "The previous answer in this chat is not finished yet. Try again in a moment.",
  });

  const next = randomUUID();
  await expect
    .poll(async () => (await send(service, next)).status, {
      interval: 1_000,
      timeout: 60_000,
    })
    .toBe(202);
  await expect
    .poll(async () => (await read(service, next)).status, { timeout: 20_000 })
    .toBe("completed");
  const { result } = await read(service, next);
  const answer = result?.output.type === "text" ? result.output.text : "";
  expect(answer).toContain("RFC");
  expect(await read(service, first)).toMatchObject({
    status: "interrupted",
    error: { message: STOPPED },
  });

  const messages = await database.query<{ role: string; text: string }>(
    `select role, content #>> '{parts,0,text}' as text
      from public.chat_thread_messages
      where user_id = $1 and visibility = 'conversation'
      order by created_at, sequence`,
    [userId],
  );
  expect(messages).toEqual([
    { role: "user", text: QUESTION },
    { role: "assistant", text: expect.stringMatching(/./) },
    { role: "assistant", text: STOPPED },
    { role: "user", text: QUESTION },
    { role: "assistant", text: answer },
  ]);
  expect(answer.startsWith(messages[1].text)).toBe(true);

  // The checkpoint of the answer names a saved state that can be read back.
  const [{ checksum, ...bundle }] = await database.query<{
    objectPath: string;
    generation: number;
    checksum: string;
  }>(
    `select state_bundle_path as "objectPath", state_generation::int as generation,
        state_bundle_checksum as checksum
      from public.ai_runtime_sessions where user_id = $1`,
    [userId],
  );
  expect(checksum).toMatch(/^[0-9a-f]{64}$/);
  const store = new ObjectStorageNativeStateCheckpointStore(
    () =>
      new ObjectStorageService({
        fetch,
        publicOrigin: services.apiUrl,
        serviceKey: "storage-key",
      }),
    new RuntimeEncryption(ENCRYPTION_KEY),
  );
  const restored = join(services.directory, "restored");
  // This also compares the checksum of the read bytes.
  await runRuntimeEffect(store.restore({ ...bundle, checksum }, restored));
  expect(await readFile(join(restored, "state.txt"), "utf8")).toBe(
    PROVIDER_STATE,
  );
  expect(services.unknownRequests).toEqual([]);
}, 120_000);
