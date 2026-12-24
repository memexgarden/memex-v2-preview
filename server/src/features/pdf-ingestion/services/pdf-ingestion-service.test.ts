import { describe, expect, it } from "vitest";
import { createLogRecorder } from "../utils/test-pdf-ingestion-deps";
import { PdfIngestionService } from "./pdf-ingestion-service";

function createService(response: () => Response) {
  return new PdfIngestionService({
    logger: createLogRecorder(),
    functionsUrl: "http://api.test/functions/v1",
    backgroundWorkerServiceToken: "token",
    fetchImpl: async () => response(),
  });
}

describe("PDF ingestion service", () => {
  it("rejects when the called function refuses or does not succeed", async () => {
    const refused = createService(
      () => new Response('{"error":"No chunks"}', { status: 500 }),
    );
    await expect(refused.dispatchIndexContent("paper")).rejects.toThrow(
      'index-content failed with status 500: {"error":"No chunks"}',
    );
    const autoTag = { contentEntityId: "paper", userId: "user-1" };
    await expect(refused.dispatchAutoTagContent(autoTag)).rejects.toThrow(
      "auto-tag-content failed with status 500",
    );

    const unsuccessful = createService(() =>
      Response.json({ success: false, message: "Index is closed" }),
    );
    await expect(unsuccessful.dispatchIndexContent("paper")).rejects.toThrow(
      "Index is closed",
    );
  });

  it("resolves when the called function succeeds", async () => {
    const service = createService(() => Response.json({ success: true }));
    await expect(service.dispatchIndexContent("paper")).resolves.toBe(
      undefined,
    );
  });
});
