import { expect, it } from "vitest";
import { runBoundaryEffect } from "../../../core/utils/boundary-effect";
import { fetchIndexingRow } from "./target";

it("a stop ends the wait for content that is not there yet", async () => {
  const controller = new AbortController();
  let reads = 0;
  const row = fetchIndexingRow(
    {
      storage: {
        search: {
          getIndexingContentEntity: async () => {
            reads += 1;
            setTimeout(() => controller.abort());
            return null;
          },
        },
      },
    },
    "content-1",
  );
  expect(reads).toBe(0);

  await expect(
    runBoundaryEffect(row, { signal: controller.signal }),
  ).rejects.toThrow("Request cancelled");
  expect(reads).toBe(1);
});
