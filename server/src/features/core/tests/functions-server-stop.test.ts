/** The stop of the functions process while a caller keeps its connection. */
import { once } from "node:events";
import { Agent, get, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "vitest";
import {
  closeFunctionsServer,
  createFunctionsTierServer,
} from "../../../../services/railway/functions/server.mjs";

test("answers the accepted request and takes no more on its connection", async () => {
  const accepted: ServerResponse[] = [];
  const server = createFunctionsTierServer(
    { tier: "always-on" },
    (_request, response) => {
      accepted.push(response);
    },
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  try {
    const caller = get({ host: "127.0.0.1", port, agent });
    const answered = once(caller, "response");
    await expect.poll(() => accepted.length).toBe(1);

    const closed = closeFunctionsServer(server);
    accepted[0]!.end("saved");
    const [response] = await answered;
    expect((await response.toArray()).join("")).toBe("saved");

    // The caller still holds its connection, for up to 60 seconds.
    await closed;
    const late = get({ host: "127.0.0.1", port, agent });
    const [error] = await once(late, "error");
    expect(error.code).toMatch(/^ECONN(REFUSED|RESET)$/);
    expect(accepted).toHaveLength(1);
  } finally {
    agent.destroy();
    server.closeAllConnections();
  }
}, 5_000);
