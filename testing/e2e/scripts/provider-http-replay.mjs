// Preloaded into the provider runtime of an E2E namespace. Requests with the
// recorded key get the recorded answer; any other call with that key fails, so
// it never reaches OpenRouter. All other requests pass through.
import { readFileSync } from "node:fs";
import { createExternalHttpReplay } from "../../../server/src/features/core/tests/external-http-replay.ts";
import { RECORDED_OPENROUTER_KEY } from "../fixtures-provider-replay.ts";

const keyCheck = JSON.parse(
  readFileSync(
    new URL("../captures/openrouter-key-check.json", import.meta.url),
    "utf8",
  ),
);
const liveFetch = globalThis.fetch;

globalThis.fetch = (input, init) => {
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  return headers.get("authorization") === `Bearer ${RECORDED_OPENROUTER_KEY}`
    ? createExternalHttpReplay([keyCheck]).fetch(input, init)
    : liveFetch(input, init);
};
