// Preloaded into each process of an E2E namespace that can call OpenRouter.
// No request to OpenRouter, TypeSafe, the book search of Open Library or the
// host of the recorded page leaves the computer: the fake answers it, whatever
// key it has. All other requests pass through.
import path from "node:path";
import process from "node:process";
import { startAgentServer } from "./agent-server.ts";
import { answerOpenRouter } from "./answer.ts";
import { answerOpenLibrary } from "./open-library.ts";
import { replayRecordedPage } from "./recorded-page.ts";

replayRecordedPage();

const liveFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const { hostname } = new URL(input instanceof Request ? input.url : input);
  if (hostname === "openrouter.ai" || hostname.endsWith(".openrouter.ai")) {
    return answerOpenRouter(new Request(input, init));
  }
  if (hostname === "openlibrary.org") {
    return answerOpenLibrary(new Request(input, init));
  }
  if (hostname === "api.typesafe.ai") {
    throw new Error(
      "A test backend asks Jev through OpenRouter, not TypeSafe.",
    );
  }
  return liveFetch(input, init);
};

if (path.basename(process.argv[1] ?? "") === "provider-runtime.js") {
  process.env.PROVIDER_RUNTIME_OPENROUTER_BASE_URL = await startAgentServer();
}
