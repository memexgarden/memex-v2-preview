// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { startOffscreenAuth } from "./offscreen-runtime";

afterEach(() => {
  vi.useRealTimers();
});

it("leaves the error text to the background when the provider's page does not answer", async () => {
  vi.useFakeTimers();
  const messages: unknown[] = [];
  startOffscreenAuth({
    requestId: "request-1",
    provider: "google",
    scopes: null,
    webExtension: {
      sendRuntimeMessage: async ({ message }: { message: unknown }) => {
        messages.push(message);
      },
    } as never,
    runtimeConfig: { publicOrigin: "https://memex.example" } as never,
    logger: { warn: () => {}, error: () => {} } as never,
  });
  expect(document.querySelectorAll("iframe")).toHaveLength(1);

  await vi.advanceTimersByTimeAsync(59_999);
  expect(messages).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);

  expect(messages).toEqual([
    {
      type: "MEMEX_OFFSCREEN_AUTH_ERROR",
      requestId: "request-1",
      provider: "google",
      error: {},
    },
  ]);
  expect(document.querySelectorAll("iframe")).toHaveLength(0);
});
