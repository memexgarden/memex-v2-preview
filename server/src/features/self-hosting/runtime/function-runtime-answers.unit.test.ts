import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import {
  LOCAL_LANDING_DEMO_OWNER_USER_ID,
  READ_ONLY_DEMO_ACCOUNT_ERROR_CODE,
  READ_ONLY_DEMO_ACCOUNT_ERROR_MESSAGE,
} from "@app/common/features/demo-mode/types";
import { startSelfHostedFunctionServer } from "~/features/core/tests/test-function-server";
import type { FunctionHandlerOptions } from "~/features/core/handlers/types";
import { backgroundWorkerServiceAuth } from "~/features/core/utils/background-worker-service-auth";

type AnswerCase = {
  title: string;
  path?: string;
  options?: FunctionHandlerOptions;
  handler?: () => unknown;
  init?: { method?: string; headers?: Record<string, string>; body?: string };
  status: number;
  body: unknown;
  allowedOrigin?: string | null;
  failures?: number;
};

afterEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
});

/** The class of the module copy that the runtime under test loads. */
async function newRequestCancelledError() {
  const { RequestCancelledError } =
    await import("~/features/core/utils/boundary-effect");
  return new RequestCancelledError();
}

describe("answers of the self-hosted function runtime", () => {
  it.each<AnswerCase>([
    {
      title: "an unknown function",
      path: "no-such-function",
      status: 404,
      body: {
        error: "function_not_found",
        message: "Function route not found",
      },
      allowedOrigin: null,
    },
    {
      title: "a browser check before the call",
      init: { method: "OPTIONS" },
      status: 204,
      body: null,
    },
    {
      title: "a browser check from a foreign origin",
      init: { method: "OPTIONS", headers: { Origin: "https://foreign.test" } },
      status: 403,
      body: { error: "Origin not allowed" },
      allowedOrigin: null,
    },
    {
      title: "a call from a foreign origin",
      init: { headers: { Origin: "https://foreign.test" } },
      status: 403,
      body: { error: "Origin not allowed" },
      allowedOrigin: null,
    },
    {
      title: "a worker function without the worker token",
      options: { serviceAuth: backgroundWorkerServiceAuth },
      status: 401,
      body: { error: "Unauthorized" },
    },
    {
      title: "a worker call that names no user",
      options: {
        serviceAuth: {
          ...backgroundWorkerServiceAuth,
          userIdHeader: "x-background-worker-user-id",
        },
      },
      init: { headers: { "x-background-worker-token": "worker-token" } },
      status: 401,
      body: { error: "Missing internal service user id" },
    },
    {
      title: "a write of the demo user",
      options: { serviceAuth: backgroundWorkerServiceAuth },
      init: {
        headers: {
          "x-background-worker-token": "worker-token",
          "x-background-worker-user-id": LOCAL_LANDING_DEMO_OWNER_USER_ID,
        },
      },
      status: 403,
      body: {
        error: READ_ONLY_DEMO_ACCOUNT_ERROR_MESSAGE,
        message: READ_ONLY_DEMO_ACCOUNT_ERROR_MESSAGE,
        errorCode: READ_ONLY_DEMO_ACCOUNT_ERROR_CODE,
      },
    },
    {
      title: "a call whose body is not JSON",
      init: { method: "POST", body: "{broken" },
      status: 400,
      body: {
        error: "The request body is not valid JSON",
        message: "The request body is not valid JSON",
      },
    },
    {
      title: "a handler that throws",
      handler: () => {
        throw new Error("handler broke");
      },
      status: 500,
      body: { error: "Internal server error", message: "handler broke" },
      failures: 1,
    },
    {
      title: "a handler that reports a cancelled call",
      handler: async () => {
        throw await newRequestCancelledError();
      },
      status: 499,
      body: { error: "Request cancelled", message: "Request cancelled" },
    },
  ])(
    "answers $title",
    async ({
      path = "prices",
      options = { skipAuthResolution: true },
      handler = () => ({ ok: true }),
      init,
      status,
      body,
      allowedOrigin = "https://memex.garden",
      failures = 0,
    }) => {
      vi.stubEnv("BACKGROUND_WORKER_SERVICE_TOKEN", "worker-token");
      vi.doMock("../../memex-services/handlers/prices.js", () => ({
        pricesOptions: options,
        prices: handler,
      }));
      const logger = new MemoryLoggerService();
      const server = await startSelfHostedFunctionServer(logger);
      try {
        const answer = await fetch(
          `${server.baseUrl}/api/v1/functions/${path}`,
          {
            ...init,
            headers: { Origin: "https://memex.garden", ...init?.headers },
          },
        );
        const text = await answer.text();
        expect(answer.status).toBe(status);
        expect(text ? JSON.parse(text) : null).toEqual(body);
        expect(answer.headers.get("access-control-allow-origin")).toBe(
          allowedOrigin,
        );
        expect(
          logger.entries.filter((entry) => entry.level === "error"),
        ).toHaveLength(failures);
      } finally {
        vi.doUnmock("../../memex-services/handlers/prices.js");
        await server.close();
      }
    },
  );

  it("closes an answer that stops in the middle", async () => {
    vi.doMock("../../memex-services/handlers/prices.js", () => ({
      pricesOptions: { skipAuthResolution: true },
      prices: () => {
        let sent = false;
        return new Response(
          new ReadableStream<Uint8Array>({
            async pull(controller) {
              if (sent) controller.error(await newRequestCancelledError());
              else controller.enqueue(new Uint8Array(1));
              sent = true;
            },
          }),
        );
      },
    }));
    const server = await startSelfHostedFunctionServer(
      new MemoryLoggerService(),
    );
    try {
      const answer = fetch(`${server.baseUrl}/api/v1/functions/prices`, {
        signal: AbortSignal.timeout(2_000),
      }).then((response) => response.arrayBuffer());
      await expect(answer).rejects.toMatchObject({ name: "TypeError" });
    } finally {
      vi.doUnmock("../../memex-services/handlers/prices.js");
      server.server.closeAllConnections();
      await server.close();
    }
  });
});
