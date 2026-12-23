import { createServer, type ServerResponse } from "node:http";
import { expect, it } from "vitest";
import { answerWithActivity } from "./request-activity";
import { sendRequest } from "./request-test-helpers";

function start(
  url: string,
  handle: (response: ServerResponse) => Promise<void>,
) {
  const activity = { started: 0, ended: 0 };
  let answered!: Promise<void>;
  const server = createServer((request, response) => {
    answered = answerWithActivity({
      request,
      response,
      beginActive: () => {
        activity.started += 1;
        return () => (activity.ended += 1);
      },
      handle: (_request, current) => handle(current),
    });
  });
  const { response, finished } = sendRequest(server, "GET", url);
  return { activity, response, finished, answered };
}

it("counts a stream as activity until its response ends", async () => {
  const run = start("/executions/1/stream", async (response) => {
    response.write("first");
  });
  await run.answered;
  expect(run.activity).toEqual({ started: 1, ended: 0 });
  run.response.end();
  await run.finished;
  expect(run.activity).toEqual({ started: 1, ended: 1 });
});

it("counts a request as activity until its handler settles", async () => {
  let settle!: () => void;
  const run = start("/connections", async (response) => {
    response.end("done");
    await new Promise<void>((resolve) => (settle = resolve));
  });
  await run.finished;
  expect(run.activity).toEqual({ started: 1, ended: 0 });
  settle();
  await run.answered;
  expect(run.activity).toEqual({ started: 1, ended: 1 });
});

it("closes the response of a failed handler and ends its activity", async () => {
  const run = start("/connections", async () => {
    throw new Error("broken");
  });
  await run.answered;
  expect(run.response.destroyed).toBe(true);
  expect(run.activity).toEqual({ started: 1, ended: 1 });
});

it("does not count a health request as activity", async () => {
  const run = start("/health", async (response) => {
    response.end("ok");
  });
  await run.answered;
  expect(run.activity).toEqual({ started: 0, ended: 0 });
});

it("ends activity when the handler throws before it returns", async () => {
  const run = start("/connections", () => {
    throw new TypeError("Invalid URL");
  });
  await run.answered;
  expect(run.response.destroyed).toBe(true);
  expect(run.activity).toEqual({ started: 1, ended: 1 });
});
