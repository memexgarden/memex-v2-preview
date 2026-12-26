import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { FAKE_OPENROUTER_KEY } from "./key.ts";
import { streamAgentResponse } from "./agent-responses.ts";

/**
 * An agent is a program of its own, so it cannot use the fetch of this process.
 * Returns the address that it uses in place of OpenRouter's.
 */
export async function startAgentServer(): Promise<string> {
  const server = createServer((request, response) => {
    const answer = async () => {
      const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
      // The agent looks for its model in a format that OpenRouter's list does
      // not have, and goes on without it.
      if (request.method === "GET" && pathname === "/api/v1/models") {
        response.writeHead(404).end();
        return;
      }
      const authorized =
        request.headers.authorization === `Bearer ${FAKE_OPENROUTER_KEY}`;
      if (!authorized || pathname !== "/api/v1/responses") {
        console.error(
          `[fake-openrouter] refused ${request.method} ${request.url} of an agent`,
        );
        response.writeHead(authorized ? 404 : 401).end();
        return;
      }
      await streamAgentResponse(JSON.parse(await text(request)), response);
    };
    answer().catch((error: unknown) => {
      console.error("[fake-openrouter]", error);
      response.destroy();
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  // It ends with the process that needs it.
  server.unref();
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}/api/v1`;
}
