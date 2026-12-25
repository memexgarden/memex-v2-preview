import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AiExecution } from "../types";
import { createStoredRequest } from "../../provider-execution/utils/test-stored-execution";
import { openServerProcesses } from "./test-server-process";

const QUESTION = "Which RFC defines HTTP 202?";
const STOPPED =
  "The answer stopped because the AI service restarted or lost its connection. Send your message again to continue.";

type Services = Awaited<ReturnType<typeof openServerProcesses>>;
type Service = Awaited<ReturnType<Services["start"]>>;
let services: Services;

beforeAll(async () => {
  services = await openServerProcesses("stored-execution-test");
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
}, 120_000);
