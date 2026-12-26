import { Effect } from "effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import type { RevenueCatWebhookEvent } from "../types";

function constantTimeEquals(expected: string, actual: string): boolean {
  const encoder = new TextEncoder();
  const expectedBytes = encoder.encode(expected);
  const actualBytes = encoder.encode(actual);
  const maxLength = Math.max(expectedBytes.length, actualBytes.length);
  let diff = expectedBytes.length ^ actualBytes.length;

  for (let index = 0; index < maxLength; index++) {
    const left = index < expectedBytes.length ? expectedBytes[index] : 0;
    const right = index < actualBytes.length ? actualBytes[index] : 0;
    diff |= left ^ right;
  }

  return diff === 0;
}

function normalizeHeaderValue(value: string): string {
  return value.trim();
}

function isAuthorizedWebhookRequest({
  request,
  services,
  revenueCatWebhookWorkflow: { expectedToken },
}: Pick<
  FunctionHandlerDeps,
  "request" | "services" | "revenueCatWebhookWorkflow"
>): boolean {
  if (!expectedToken) {
    services.logger.error("REVENUECAT_WEBHOOK_AUTH_TOKEN not configured");
    return false;
  }

  const providedHeader = normalizeHeaderValue(
    request.headers.get("Authorization") ?? "",
  );
  if (!providedHeader) {
    return false;
  }

  return (
    constantTimeEquals(expectedToken, providedHeader) ||
    constantTimeEquals(`Bearer ${expectedToken}`, providedHeader)
  );
}

export function revenueCatWebhook(
  _payload: unknown,
  deps: FunctionHandlerDeps,
): Effect.Effect<Response, unknown> {
  return Effect.gen(function* () {
    if (!isAuthorizedWebhookRequest(deps)) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const { event } = yield* Effect.tryPromise({
      try: async () =>
        JSON.parse(await deps.request.text()) as {
          event?: RevenueCatWebhookEvent;
        },
      catch: (error) => error,
    });
    if (!event?.type) {
      return Response.json(
        { error: "Invalid RevenueCat event payload" },
        { status: 400 },
      );
    }

    yield* deps.revenueCatWebhookWorkflow.logic.process(event);
    return Response.json({ success: true });
  });
}

export const revenueCatWebhookOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  skipBodyParsing: true,
};
