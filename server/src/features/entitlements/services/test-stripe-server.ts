import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { onTestFinished, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { StripeService } from "./stripe-service";

/** Long enough for a stopped request to close its connection to the server. */
const STOPPED_REQUEST_MS = 100;

export interface StripeRequest {
  /** For example `POST /payment_intents`, without the query. */
  route: string;
  form: Record<string, string>;
  idempotencyKey?: string;
  /** `stopped` when the caller closed the request before its answer. */
  result: "open" | "answered" | "stopped";
}

type StripeAnswer = { status?: number; body: unknown };

async function readForm(request: IncomingMessage) {
  let body = "";
  for await (const chunk of request) body += String(chunk);
  return Object.fromEntries(new URLSearchParams(body));
}

/** A local server in place of Stripe, and the real Service that calls it. */
export async function startTestStripe(
  answer: (request: StripeRequest) => StripeAnswer,
) {
  const requests: StripeRequest[] = [];
  const release = Promise.withResolvers<void>();
  let heldRoute: string | null = null;
  const isHeld = ({ route }: StripeRequest) =>
    heldRoute !== null && route.startsWith(heldRoute);

  const server = createServer(async (incoming, response) => {
    const { pathname } = new URL(incoming.url ?? "/", "http://stripe.test");
    const request: StripeRequest = {
      route: `${incoming.method} ${pathname}`,
      form: await readForm(incoming),
      idempotencyKey: incoming.headers["idempotency-key"]?.toString(),
      result: "open",
    };
    response.on("close", () => {
      request.result = response.writableFinished ? "answered" : "stopped";
    });
    requests.push(request);
    if (isHeld(request)) await release.promise;
    const { status = 200, body } = answer(request);
    response
      .writeHead(status, { "Content-Type": "application/json" })
      .end(typeof body === "string" ? body : JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    release.resolve();
    server.closeAllConnections();
    server.close();
  });

  const { port } = server.address() as AddressInfo;
  const service = new StripeService({
    apiUrl: `http://127.0.0.1:${port}`,
    secretKey: "sk_test_local",
    webAppOrigin: "https://memex.garden",
    logger: new MemoryLoggerService(),
  });

  /**
   * Calls `leave` while `count` requests to `route` wait for their answer, and
   * then answers them.
   */
  const leaveDuring = async ({
    route,
    count = 1,
    leave,
  }: {
    route: string;
    count?: number;
    leave: () => void;
  }) => {
    heldRoute = route;
    await vi.waitUntil(() => requests.filter(isHeld).length === count, {
      timeout: 10_000,
    });
    leave();
    await new Promise((resolve) => setTimeout(resolve, STOPPED_REQUEST_MS));
    release.resolve();
    await vi.waitUntil(() => requests.every(({ result }) => result !== "open"));
  };

  return { requests, service, leaveDuring };
}
