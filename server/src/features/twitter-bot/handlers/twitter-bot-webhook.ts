import { Effect } from "effect";
import type { WrapperDeps, WrapperOptions } from "@shared/wrapper.ts";

function jsonResponse(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
    },
  });
}

export function twitterBotWebhook(
  _payload: unknown,
  { request, twitterBotWorkflow }: WrapperDeps,
): Effect.Effect<Response, unknown> {
  return Effect.gen(function* () {
    const webhookStartedAt = Date.now();

    if (request.method === "GET") {
      const crcToken = new URL(request.url).searchParams.get("crc_token");
      if (!crcToken) {
        return jsonResponse({ error: "Missing crc_token" }, 400);
      }

      const responseToken = yield* Effect.try({
        try: () => twitterBotWorkflow.getWebhookCrcResponseToken(crcToken),
        catch: (error) => error,
      });
      if (!responseToken) {
        return jsonResponse({ error: "Invalid crc_token" }, 400);
      }

      return jsonResponse({ response_token: responseToken });
    }

    const rawBody = yield* Effect.tryPromise({
      try: () => request.text(),
      catch: (error) => error,
    });
    const signatureHeader =
      request.headers.get("x-twitter-webhooks-signature") ??
      request.headers.get("X-Twitter-Webhooks-Signature");
    const isSigned = yield* Effect.try({
      try: () =>
        twitterBotWorkflow.verifyWebhookSignature(rawBody, signatureHeader),
      catch: (error) => error,
    });
    if (!isSigned) {
      return jsonResponse({ error: "Invalid webhook signature" }, 401);
    }

    const payload = yield* Effect.try({
      try: () => JSON.parse(rawBody) as unknown,
      catch: (error) => error,
    });
    return jsonResponse(
      yield* twitterBotWorkflow.processWebhook({ payload, webhookStartedAt }),
    );
  });
}

export const twitterBotWebhookOptions: WrapperOptions = {
  requiresAuth: false,
  skipBodyParsing: true,
};
