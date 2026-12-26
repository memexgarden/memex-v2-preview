import { Effect } from "effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import {
  AiProviderGatewayError,
  createAiProviderGatewayErrorResponse,
} from "../utils/provider-gateway-contract";
import { normalizeGatewayChatCompletionBody } from "../logic/ai-provider-gateway-logic";

function errorResponse(message: string, status: number): Response {
  return new Response(
    JSON.stringify({ error: { message, type: "invalid_request_error" } }),
    { status, headers: { "Content-Type": "application/json" } },
  );
}

function getGatewayErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (error && typeof error === "object") {
    const value = error as Record<string, unknown>;
    if (typeof value.message === "string" && value.message.trim()) {
      return value.message;
    }
    try {
      return JSON.stringify(value);
    } catch {
      // Fall through to String below.
    }
  }
  return String(error);
}

function assertChatCompletionsPath(request: Request): void {
  if (
    !new URL(request.url).pathname
      .replace(/\/+$/, "")
      .endsWith("/chat/completions")
  ) {
    throw new Error("Only /v1/chat/completions is supported");
  }
}

export const aiProviderGatewayOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  oauthExposure: false,
  serviceAuth: {
    envVar: "AGENT_RUNTIME_INTERNAL_TOKEN",
    headerName: "x-agent-service-token",
  },
  skipBodyParsing: true,
};

export function aiProviderGateway(
  _input: undefined,
  deps: FunctionHandlerDeps,
): Effect.Effect<Response> {
  return Effect.gen(function* () {
    if (deps.userId !== null) {
      return errorResponse("Service authentication is required", 403);
    }
    if (deps.request.method !== "POST") {
      return errorResponse("Method not allowed", 405);
    }
    const body = yield* Effect.tryPromise({
      try: async () => {
        assertChatCompletionsPath(deps.request);
        return normalizeGatewayChatCompletionBody(await deps.request.json());
      },
      catch: (error) => error,
    });
    return yield* deps.aiProviderGatewayWorkflow.dispatch({
      body,
      headers: deps.request.headers,
      signal: deps.request.signal,
    });
  }).pipe(
    Effect.catch((error) =>
      Effect.succeed(
        error instanceof AiProviderGatewayError
          ? createAiProviderGatewayErrorResponse(error)
          : errorResponse(getGatewayErrorMessage(error), 400),
      ),
    ),
  );
}
