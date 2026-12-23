// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { startDashboard } from "./test-search-logic";

it("shows the failed URLs when the removal of an old share key entry fails", async () => {
  const failedUrl = {
    id: "123e4567-e89b-42d3-a456-426614174000",
    url: "https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal",
    normalized_url: "developer.mozilla.org/en-us/docs/web/api/abortsignal",
  };
  const shareKey = {
    id: "123e4567-e89b-42d3-a456-426614174001",
    url: "memexShareKey",
    normalized_url: "mobileappsharekey",
  };
  const failure = new Error("Server unavailable");
  const { logic, errors } = await startDashboard({
    answers: {
      "pageInteractions.listFailedUrlInboxEntries": [shareKey, failedUrl],
      "pageInteractions.deleteFailedUrlInboxEntry": async () => {
        throw failure;
      },
    },
  });

  expect(logic.state.failedUrlInboxEntries).toEqual([failedUrl]);
  expect(logic.state.failedUrlInboxLoadState).toBe("success");
  expect(errors).toEqual([
    expect.objectContaining({ type: "captureError", error: failure }),
  ]);
});

it("shows the failed URL again when its retry reply cannot be used", async () => {
  const failedUrl = {
    id: "123e4567-e89b-42d3-a456-426614174000",
    url: "https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal",
    normalized_url: "developer.mozilla.org/en-us/docs/web/api/abortsignal",
  };
  const { logic, errors } = await startDashboard({
    answers: {
      "pageInteractions.listFailedUrlInboxEntries": [failedUrl],
      "pageInteractions.retryFailedUrlInboxEntry": null,
    },
  });

  await expect(logic.retryFailedUrlInboxEntry(failedUrl)).rejects.toThrow();

  expect(logic.state.failedUrlInboxEntries).toEqual([failedUrl]);
  expect(errors).toEqual([
    expect.objectContaining({
      options: { context: "failed-url-inbox-retry", errorClass: "yellow" },
    }),
  ]);
});
