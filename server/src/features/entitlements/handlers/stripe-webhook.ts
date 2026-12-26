import { Cause, Effect } from "effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { captureBackendSentryException } from "../../core/errors/process-error-handler";
import { verifyStripeSignature } from "./stripe-signature";
import type { StripeWebhookEvent } from "../types";

export function stripeWebhook(
  _payload: unknown,
  deps: FunctionHandlerDeps,
): Effect.Effect<Response, unknown> {
  return Effect.gen(function* () {
    const { webhookSecret } = deps.stripeWebhookWorkflow;
    if (!webhookSecret) {
      deps.services.logger.error("STRIPE_WEBHOOK_SECRET not configured");
      return new Response("Webhook not configured", { status: 500 });
    }

    const signatureHeader = deps.request.headers.get("Stripe-Signature");
    if (!signatureHeader) {
      deps.services.logger.error("Missing Stripe-Signature header");
      return new Response("Missing signature", { status: 401 });
    }

    const rawBody = yield* Effect.tryPromise({
      try: () => deps.request.text(),
      catch: (error) => error,
    });
    const isValidSignature = yield* verifyStripeSignature({
      rawBody,
      signatureHeader,
      webhookSecret,
    });
    if (!isValidSignature) {
      deps.services.logger.error("Invalid Stripe webhook signature");
      return new Response("Invalid signature", { status: 401 });
    }

    return yield* processDelivery(rawBody, deps);
  });
}

/** One signed delivery. It finishes, with its failure report, for any caller. */
function processDelivery(
  rawBody: string,
  { services, stripeWebhookWorkflow: { logic } }: FunctionHandlerDeps,
): Effect.Effect<Response, unknown> {
  return Effect.try({
    try: () => JSON.parse(rawBody) as StripeWebhookEvent,
    catch: (error) => error,
  }).pipe(
    Effect.flatMap((event) => logic.process(event)),
    Effect.map((message) => new Response(message, { status: 200 })),
    // Stripe redelivers an event after a 5xx response. Log the error and
    // send it to Sentry. Return a generic response to Stripe.
    Effect.catchCause((cause) =>
      Effect.tryPromise({
        try: async () => {
          const error = Cause.squash(cause);
          services.logger.error("Stripe webhook processing failed", { error });
          await captureBackendSentryException(error, {
            context: "entitlements:stripe-webhook",
          });
          return new Response("Webhook processing failed", { status: 500 });
        },
        catch: (error) => error,
      }),
    ),
    Effect.uninterruptible,
  );
}

export const stripeWebhookOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  skipBodyParsing: true,
};
