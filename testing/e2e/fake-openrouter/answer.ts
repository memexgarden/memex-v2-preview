import keyCheck from "../captures/openrouter-key-check.json" with { type: "json" };
import refusedKey from "../captures/openrouter-key-refused.json" with { type: "json" };
import modelList from "../captures/openrouter-models.json" with { type: "json" };
import { FAKE_OPENROUTER_KEY } from "./key.ts";
import type { ExternalHttpCapture } from "../../../server/src/features/core/tests/external-http-replay.ts";
import { answerCompletion } from "./completions.ts";
import { answerDecisions } from "./decisions.ts";
import { answerEmbeddings } from "./embeddings.ts";

export function recorded({ outcome }: ExternalHttpCapture): () => Response {
  if (outcome.type !== "response")
    throw new Error("the capture has no response");
  const { body, headers, status } = outcome;
  return () => new Response(body, { status, headers });
}

const keyAccepted = recorded(keyCheck as ExternalHttpCapture);
const keyRefused = recorded(refusedKey as ExternalHttpCapture);
const models = recorded(modelList as ExternalHttpCapture);

const POSTS: Record<string, (body: never) => unknown> = {
  "/api/v1/embeddings": answerEmbeddings,
  "/api/v1/chat/completions": answerCompletion,
  "/api/alpha/decisions": answerDecisions,
};

function hasFakeKey(request: Request): boolean {
  return (
    request.headers.get("authorization") === `Bearer ${FAKE_OPENROUTER_KEY}`
  );
}

/**
 * Answers a request to OpenRouter without the network. A request that it does
 * not know gets an error, which the test then shows, and a line in the log.
 */
export async function answerOpenRouter(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  // OpenRouter lists its models without a key.
  if (request.method === "GET" && pathname === "/api/v1/models") {
    return models();
  }
  if (!hasFakeKey(request)) return keyRefused();
  if (request.method === "GET" && pathname === "/api/v1/key") {
    return keyAccepted();
  }
  try {
    const answer = request.method === "POST" ? POSTS[pathname] : undefined;
    if (!answer) throw new Error("no answer for this address");
    return Response.json(answer((await request.json()) as never));
  } catch (error) {
    const message = `[fake-openrouter] ${request.method} ${pathname}: ${
      error instanceof Error ? error.message : String(error)
    }. Add it in testing/e2e/fake-openrouter.`;
    console.error(message);
    return Response.json({ error: { message, code: 400 } }, { status: 400 });
  }
}
