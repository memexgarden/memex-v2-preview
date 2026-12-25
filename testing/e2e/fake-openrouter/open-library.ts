import bookSearches from "../captures/kindle-clippings-open-library.json" with { type: "json" };
import type { ExternalHttpCapture } from "../../../server/src/features/core/tests/external-http-replay.ts";
import { recorded } from "./answer.ts";

/** Answers a book search from its recording, or fails like the fake OpenRouter. */
export function answerOpenLibrary(request: Request): Response {
  const search = (bookSearches as ExternalHttpCapture[]).find(
    (capture) => capture.request.url === request.url,
  );
  if (request.method === "GET" && search) return recorded(search)();
  const message = `[fake-openrouter] ${request.method} ${request.url}: no recorded book search. Add it in testing/e2e/fake-openrouter.`;
  console.error(message);
  return Response.json({ error: message }, { status: 400 });
}
