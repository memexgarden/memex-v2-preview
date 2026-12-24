import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, onTestFinished, test } from "vitest";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import { PostgrestSearchService } from "./postgrest-search-service";

test("a search that stops closes an answer that is still arriving", async () => {
  const connectionClosed = Promise.withResolvers<void>();
  const server = createServer((_request, response) => {
    response.on("close", () => connectionClosed.resolve());
    // The headers and the first byte arrive. The rest never does.
    response.writeHead(200, { "content-type": "application/json" });
    response.write("[");
  }).listen(0, "127.0.0.1");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const headersArrived = Promise.withResolvers<void>();
  const service = new PostgrestSearchService({
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      headersArrived.resolve();
      return response;
    },
  });
  const client = new AbortController();
  const outcome = expect(
    runBoundaryEffect(
      service.executeSearchRpc({
        apiUrl: `http://127.0.0.1:${port}`,
        rpcName: "qdrant_search_content_scope_v1",
        apiKey: "key",
        authorizationHeader: "Bearer key",
        payload: {},
      }),
      { signal: client.signal },
    ),
  ).rejects.toThrow(RequestCancelledError);
  await headersArrived.promise;
  await new Promise((resolve) => setImmediate(resolve));

  client.abort();

  await outcome;
  await connectionClosed.promise;
});
