import { Effect } from "effect";
import { resolveParakeetModelArtifactPath } from "@app/common/features/core/utils/instance/public-gateway-routes";
import { runForClient } from "../../core/handlers/handler-effect";

/** What a download, a resumed download and a revalidation need. */
const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "accept-encoding",
  "if-modified-since",
  "if-none-match",
  "if-range",
  "range",
  "user-agent",
];

function answerUnreachableHost(artifactPath: string, error: unknown): Response {
  console.error(
    JSON.stringify({
      event: "edge_router.model_file_fetch_error",
      path: artifactPath,
      errorName: error instanceof Error ? error.name : "UnknownError",
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  return new Response("Model file is unavailable", {
    status: 502,
    headers: {
      "access-control-allow-origin": "*",
      "cache-control": "no-store",
    },
  });
}

function createClientResponse(method: string, upstream: Response): Response {
  const headers = new Headers(upstream.headers);
  headers.delete("set-cookie");
  headers.set("access-control-allow-origin", "*");
  headers.set(
    "access-control-expose-headers",
    "Accept-Ranges, Content-Length, Content-Range, ETag, Last-Modified",
  );
  headers.set(
    "cache-control",
    upstream.ok || upstream.status === 304
      ? "public, max-age=31536000, immutable"
      : "no-store",
  );

  return new Response(method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
}

/**
 * Serves the pinned files of a speech model from the public model host. A file
 * never changes, so a client keeps it for a year; it must not keep a failure.
 */
export async function proxyModelFileRequest(
  request: Request,
  env: { HUGGING_FACE_ORIGIN: string },
  apiPath: string,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "GET, HEAD, OPTIONS",
        "access-control-allow-origin": "*",
        "access-control-max-age": "86400",
      },
    });
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", {
      status: 405,
      headers: { allow: "GET, HEAD, OPTIONS" },
    });
  }

  const artifactPath = resolveParakeetModelArtifactPath(apiPath);
  if (!artifactPath) {
    return new Response("Not found", { status: 404 });
  }

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value != null) headers.set(name, value);
  }

  return runForClient(
    Effect.tryPromise({
      // The signal of the request also stops the body, after the headers came.
      try: () =>
        fetch(
          new URL(
            `${env.HUGGING_FACE_ORIGIN.replace(/\/$/, "")}${artifactPath}`,
          ),
          {
            method: request.method,
            headers,
            redirect: "follow",
            signal: request.signal,
          },
        ),
      catch: (error) => error,
    }).pipe(
      Effect.match({
        onSuccess: (upstream) => createClientResponse(request.method, upstream),
        onFailure: (error) => answerUnreachableHost(artifactPath, error),
      }),
    ),
    {
      signal: request.signal,
      createClientLeftError: () =>
        new DOMException("The client left", "AbortError"),
    },
  );
}
