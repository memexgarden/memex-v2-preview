/** The ranking of search results asks the provider runtime for the chat model. */
import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, onTestFinished } from "vitest";
import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import { SearchRerankLogic } from "./search-rerank-logic";

it("asks for the model without a wait, and ends the request when the search stops", async () => {
  // This runtime never answers.
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const logic = new SearchRerankLogic({
    services: {
      providerRuntime: new ProviderRuntimeService({
        serviceUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        internalToken: "test-token",
      }),
    },
  } as unknown as ConstructorParameters<typeof SearchRerankLogic>[0]);
  const asked = once(server, "request") as Promise<[IncomingMessage]>;
  const search = new AbortController();

  const ranking = logic.rerankCandidates({
    userId: "user-1",
    request: new Request("http://localhost", { signal: search.signal }),
    query: "photosynthesis",
    candidates: [{ id: "page-1", type: "web", evidence: [] }],
  });
  const [request] = await asked;
  expect(request.url).toBe(
    "/preferences/chat/selection?waitForFirstFill=false",
  );
  const closed = once(request.socket, "close");
  search.abort();

  await expect(ranking).rejects.toThrow();
  await closed;
});
