import type { SearchRerankCandidateSummary } from "../logic/types";

const MAX_REQUEST_BYTES = 24_000;
const MAX_SNIPPET_CHARS = 325;

function matchedChunkText(summary: SearchRerankCandidateSummary): string {
  for (const evidence of summary.evidence) {
    const matched = evidence.chunks.find((chunk) => chunk.role === "matched");
    if (matched) return matched.text;
  }
  return "";
}

/** What Jev reads of a search candidate: its title and its first matched text. */
export function toJevSearchDocument(
  candidate: SearchRerankCandidateSummary,
): string {
  return [
    candidate.title,
    matchedChunkText(candidate).slice(0, MAX_SNIPPET_CHARS),
  ]
    .filter(Boolean)
    .join("\n");
}

/** Shortens every document to the longest common limit that fits in a request. */
export function fitJevSearchRequest<Request>(
  documents: string[],
  makeRequest: (documents: string[]) => Request,
): Request {
  const encoder = new TextEncoder();
  const fits = (request: Request) =>
    encoder.encode(JSON.stringify(request)).length <= MAX_REQUEST_BYTES;
  const makeCappedRequest = (cap: number) =>
    makeRequest(
      documents.map((text) =>
        text.slice(0, cap).replace(/[\uD800-\uDBFF]$/u, ""),
      ),
    );
  let high = Math.max(...documents.map((text) => text.length));
  const full = makeCappedRequest(high);
  if (fits(full)) return full;
  let low = 1;
  let best: Request | undefined;
  while (low <= high) {
    const cap = Math.floor((low + high) / 2);
    const request = makeCappedRequest(cap);
    if (fits(request)) {
      best = request;
      low = cap + 1;
    } else {
      high = cap - 1;
    }
  }
  if (!best) throw new Error("Search exceeds the Jev rerank request budget");
  return best;
}
