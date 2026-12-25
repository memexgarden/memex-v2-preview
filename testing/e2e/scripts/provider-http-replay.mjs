// Preloaded into core and the provider runtime of an E2E namespace. Requests
// with the recorded key and book searches get their recorded answers. A call
// of these without a recording fails, so it never reaches the provider. All
// other requests pass through.
import { readFileSync } from "node:fs";
import { createExternalHttpReplay } from "../../../server/src/features/core/tests/external-http-replay.ts";
import { RECORDED_OPENROUTER_KEY } from "../fixtures-provider-replay.ts";

const readCapture = (name) =>
  JSON.parse(
    readFileSync(new URL(`../captures/${name}`, import.meta.url), "utf8"),
  );
const keyCheck = readCapture("openrouter-key-check.json");
const bookSearches = readCapture("kindle-clippings-open-library.json");
const liveFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (new URL(url).hostname === "openlibrary.org") {
    // The app searches several books at once, in no fixed order.
    const search = bookSearches.find(({ request }) => request.url === url);
    if (!search) {
      throw new Error(`No recorded Open Library answer for ${url}`);
    }
    return createExternalHttpReplay([search]).fetch(input, init);
  }
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  return headers.get("authorization") === `Bearer ${RECORDED_OPENROUTER_KEY}`
    ? createExternalHttpReplay([keyCheck]).fetch(input, init)
    : liveFetch(input, init);
};
