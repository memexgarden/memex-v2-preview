import { Effect } from "effect";
import { expect, it } from "vitest";
import { SafeOutboundRequestService } from "../../core/services/safe-outbound-request-service";
import { LinkedInService } from "./linkedin-service";

it("reports an outbound deadline as a LinkedIn timeout", async () => {
  const outbound = new SafeOutboundRequestService(
    async () => {
      throw new DOMException("Deadline expired", "TimeoutError");
    },
    async () => ["93.184.216.34"],
  );
  const service = new LinkedInService({ outbound });
  await expect(
    Effect.runPromise(
      service.fetchPublicPostHtmlEffect("https://example.com/"),
    ),
  ).rejects.toMatchObject({
    reason: "timeout",
  });
});
