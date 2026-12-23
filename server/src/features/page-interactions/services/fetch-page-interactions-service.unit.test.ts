import { expect, it } from "vitest";
import { backendLogger } from "../../core/live/backend-logger";
import { FetchPageInteractionsService } from "./fetch-page-interactions-service";

it("reports an outbound header timeout as a PDF gateway timeout", async () => {
  const service = new FetchPageInteractionsService({
    fetch,
    logger: backendLogger,
    firecrawl: { apiKey: "", baseUrl: "", maxConcurrency: 1 },
    fetchOutboundResponse: async () => {
      throw new DOMException("Deadline expired", "TimeoutError");
    },
  });
  await expect(
    service.fetchPdfSource({
      url: "https://example.com/document.pdf",
      rangeHeader: null,
      timeoutMs: 100,
      maxResponseBytes: 1024,
    }),
  ).rejects.toMatchObject({ status: 504 });
});
