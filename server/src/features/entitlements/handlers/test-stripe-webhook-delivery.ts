import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ExternalHttpCapture, TestBackend } from "../../core/tests/api";
import type { StripeKeys } from "./test-stripe-billing";

// Set to record real events (and the webhook's real answers) as redacted
// replay captures in ../testing/captures, for offline tests.
const RECORD_CAPTURES = process.env.MEMEX_RECORD_STRIPE_CAPTURES === "1";
const CAPTURES_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../testing/captures",
);
// The Stripe-Version the product's Stripe service sends
// (entitlements/services/stripe-service.ts, STRIPE_API_VERSION).
const PRODUCT_STRIPE_API_VERSION = "2026-06-24.dahlia";
const REDACTED = "[REDACTED]";
const PRIVATE_FIELD =
  /email|client_secret|receipt_url|^url$|^phone$|^ip_address$/;

function redactJson(value: unknown, at: string, redactions: string[]): unknown {
  if (Array.isArray(value)) {
    return value.map((item, index) =>
      redactJson(item, `${at}[${index}]`, redactions),
    );
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => {
        const where = at ? `${at}.${key}` : key;
        if (PRIVATE_FIELD.test(key) && item != null && item !== "") {
          redactions.push(where);
          return [key, REDACTED];
        }
        return [key, redactJson(item, where, redactions)];
      }),
    );
  }
  return value;
}

function writeCapture(name: string, capture: ExternalHttpCapture) {
  mkdirSync(CAPTURES_DIR, { recursive: true });
  writeFileSync(
    path.join(CAPTURES_DIR, `${name}.json`),
    `${JSON.stringify(capture, null, 4)}\n`,
  );
}

const STRIPE_REDELIVERY_ATTEMPTS = 4;
const STRIPE_REDELIVERY_DELAY_MS = 5_000;

export async function deliver(
  backend: TestBackend,
  rawBody: string,
  signatureHeader: string,
  captureName?: string,
) {
  const send = () =>
    backend.callFunction<string>("stripe-webhook", {
      rawBody,
      headers: { "Stripe-Signature": signatureHeader },
    });
  // Stripe redelivers an event whose delivery got a 5xx answer
  // (https://docs.stripe.com/webhooks#retries), for example after the
  // webhook's Stripe read met a lock_timeout while Stripe still processed
  // the object. This helper does the same, seconds apart instead of hours.
  let result = await send();
  for (
    let attempt = 1;
    result.status >= 500 && attempt < STRIPE_REDELIVERY_ATTEMPTS;
    attempt++
  ) {
    await new Promise((resolve) =>
      setTimeout(resolve, STRIPE_REDELIVERY_DELAY_MS),
    );
    result = await send();
  }
  if (RECORD_CAPTURES && captureName) {
    const redactions: string[] = ["request.headers.stripe-signature"];
    const body = JSON.stringify(
      redactJson(JSON.parse(rawBody), "request.body", redactions),
    );
    writeCapture(`webhook-${captureName}`, {
      provenance: {
        source:
          "Stripe test-mode event made by a real test-mode payment in server/src/features/entitlements/handlers/stripe-billing.test.ts, read from Stripe GET /v1/events (account API version), delivered to the local namespace stripe-webhook function; outcome is that function's real answer",
        provider: "stripe",
        capturedAt: new Date().toISOString(),
        redactions,
      },
      request: {
        method: "POST",
        url: "http://localhost/api/v1/functions/stripe-webhook",
        headers: {
          "content-type": "application/json",
          "stripe-signature": REDACTED,
        },
        body,
      },
      outcome: {
        type: "response",
        status: result.status,
        headers: { "content-type": "text/plain;charset=UTF-8" },
        body:
          typeof result.body === "string"
            ? result.body
            : JSON.stringify(result.body),
      },
    });
  }
  return result;
}

/** Records the Stripe API read the product makes for a refund or dispute. */
async function recordProductStripeRead(
  keys: StripeKeys,
  name: string,
  apiPath: string,
) {
  if (!RECORD_CAPTURES) return;
  const url = `https://api.stripe.com/v1/${apiPath}`;
  const response = await fetch(url, {
    headers: {
      authorization: `Bearer ${keys.secretKey}`,
      "Stripe-Version": PRODUCT_STRIPE_API_VERSION,
    },
  });
  const redactions: string[] = ["request.headers.authorization"];
  const body = JSON.stringify(
    redactJson(await response.json(), "outcome.body", redactions),
  );
  writeCapture(`api-${name}`, {
    provenance: {
      source: `Stripe test-mode API, GET /v1/${apiPath.replace(/\/[a-z]{2,3}_[A-Za-z0-9]+$/, "/<id>")} with the product's Stripe-Version, for a payment made in server/src/features/entitlements/handlers/stripe-billing.test.ts`,
      provider: "stripe",
      capturedAt: new Date().toISOString(),
      redactions,
    },
    request: {
      method: "GET",
      url,
      headers: {
        authorization: REDACTED,
        "stripe-version": PRODUCT_STRIPE_API_VERSION,
      },
      body: null,
    },
    outcome: {
      type: "response",
      status: response.status,
      headers: { "content-type": "application/json" },
      body,
    },
  });
}
