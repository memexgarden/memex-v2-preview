/** The stop of the functions process while a caller keeps its connection. */
import { once } from "node:events";
import type { ServerResponse } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { expect, onTestFinished, test } from "vitest";
import { runBoundaryEffect } from "../utils/boundary-effect";
import { createServerClose } from "../../../../services/railway/functions/server-close.mjs";
import { createFunctionsTierServer } from "../../../../services/railway/functions/server.mjs";

const REQUEST = "GET / HTTP/1.1\r\nHost: memex.example\r\n\r\n";

async function startServer({ hold = false } = {}) {
  const accepted: ServerResponse[] = [];
  const server = createFunctionsTierServer(
    { tier: "always-on" },
    (_request, response) => {
      accepted.push(response);
      if (!hold && accepted.length > 1) response.end("saved");
    },
  );
  const close = createServerClose(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => server.closeAllConnections());
  const { port } = server.address() as AddressInfo;
  const caller = connect(port, "127.0.0.1");
  caller.on("error", () => undefined);
  await once(caller, "connect");
  return { accepted, server, caller, stop: () => runBoundaryEffect(close) };
}

test.each([false, true])(
  "serves no request that comes directly after an answer, headers sent before the stop: %s",
  async (hasHeaders) => {
    const { accepted, caller, stop } = await startServer();
    let answers = "";
    caller.on("data", (chunk) => {
      answers += String(chunk);
      if (String(chunk).includes("saved")) caller.write(REQUEST);
    });
    caller.write(REQUEST);
    await expect.poll(() => accepted.length).toBe(1);
    if (hasHeaders) accepted[0]!.write("first part, ");

    const ended = once(caller, "close");
    const closed = stop();
    accepted[0]!.end("saved");
    await closed;
    await ended;

    expect(answers.match(/saved/g)).toHaveLength(1);
    expect(accepted).toHaveLength(1);
  },
  5_000,
);

test("does not wait for a connection that has sent no request", async () => {
  const { accepted, stop } = await startServer();
  await stop();
  expect(accepted).toEqual([]);
}, 5_000);

test("finishes each accepted answer of one connection before it closes it", async () => {
  const { accepted, caller, stop } = await startServer({ hold: true });
  let answers = "";
  caller.on("data", (chunk) => (answers += String(chunk)));
  caller.write(REQUEST + REQUEST);
  await expect.poll(() => accepted.length).toBe(2);

  const ended = once(caller, "close");
  const closed = stop();
  accepted[0]!.end("first saved");
  await expect.poll(() => answers).toContain("first saved");
  accepted[1]!.end("second saved");
  await closed;
  await ended;

  const [firstAnswer, secondAnswer] = answers.split("first saved");
  expect(firstAnswer).not.toMatch(/connection: close/i);
  expect(secondAnswer).toMatch(/connection: close[^]*second saved$/i);
}, 5_000);

test("takes no request that comes behind an accepted one after the stop", async () => {
  const { accepted, server, caller, stop } = await startServer({ hold: true });
  let answers = "";
  caller.on("data", (chunk) => (answers += String(chunk)));
  caller.write(REQUEST);
  await expect.poll(() => accepted.length).toBe(1);

  const ended = once(caller, "close");
  const closed = stop();
  const lateRequest = once(server, "request");
  caller.write(REQUEST);
  await lateRequest;
  accepted[0]!.end("saved");
  await closed;
  await ended;

  expect(answers).toMatch(/connection: close[^]*saved$/i);
  expect(accepted).toHaveLength(1);
}, 5_000);
