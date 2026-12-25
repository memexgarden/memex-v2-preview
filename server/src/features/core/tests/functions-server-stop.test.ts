/** The stop of the functions process while a caller keeps its connection. */
import { once } from "node:events";
import type { ServerResponse } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { expect, onTestFinished, test } from "vitest";
import { runBoundaryEffect } from "../utils/boundary-effect";
import { createServerClose } from "../../../../services/railway/functions/server-close.mjs";
import { createFunctionsTierServer } from "../../../../services/railway/functions/server.mjs";

const REQUEST = "GET / HTTP/1.1\r\nHost: memex.example\r\n\r\n";

async function startServer() {
  const accepted: ServerResponse[] = [];
  const server = createFunctionsTierServer(
    { tier: "always-on" },
    (_request, response) => {
      accepted.push(response);
      if (accepted.length > 1) response.end("saved");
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
  return { accepted, caller, stop: () => runBoundaryEffect(close) };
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
