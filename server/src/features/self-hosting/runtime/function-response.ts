import type { FunctionHandlerOptions } from "~/features/core/handlers/types";
import type { SelfHostedServerConfig } from "./config";

export function jsonResponse(
  value: unknown,
  status: number,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      ...headers,
    },
  });
}

export function withHeaders(
  response: Response,
  additionalHeaders: Record<string, string>,
): Response {
  if (Object.keys(additionalHeaders).length === 0) return response;
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(additionalHeaders)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function resolveFunctionCorsHeaders(params: {
  request: Request;
  options: FunctionHandlerOptions;
  config: SelfHostedServerConfig;
}): { allowed: boolean; headers: Record<string, string> } {
  const origin = params.request.headers.get("origin");
  if (!origin) return { allowed: true, headers: {} };

  const functionOrigins = params.options.cors?.allowedOrigins ?? [];
  const allowed =
    functionOrigins.includes("*") ||
    functionOrigins.includes(origin) ||
    params.config.allowedCorsOrigins.includes(origin) ||
    params.config.allowedExtensionOrigins.includes(origin);
  if (!allowed) return { allowed: false, headers: {} };

  const headers: Record<string, string> = {
    "Access-Control-Allow-Origin": origin,
    Vary: "Origin",
  };
  if (params.options.cors?.allowCredentials ?? true) {
    headers["Access-Control-Allow-Credentials"] = "true";
  }
  return { allowed: true, headers };
}

function readValidHttpErrorStatus(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 400 &&
    value <= 599
    ? value
    : undefined;
}

export function normalizeFunctionError(error: unknown): {
  message: string;
  errorCode?: string;
  httpStatus?: number;
} {
  if (error instanceof Error) {
    const typedError = error as Error & {
      errorCode?: unknown;
      httpStatus?: unknown;
    };
    const httpStatus = readValidHttpErrorStatus(typedError.httpStatus);
    return {
      message: error.message,
      ...(typeof typedError.errorCode === "string"
        ? { errorCode: typedError.errorCode }
        : {}),
      ...(httpStatus !== undefined ? { httpStatus } : {}),
    };
  }
  if (error && typeof error === "object") {
    const value = error as Record<string, unknown>;
    const httpStatus = readValidHttpErrorStatus(value.httpStatus);
    return {
      message:
        typeof value.message === "string"
          ? value.message
          : JSON.stringify(value),
      ...(typeof value.errorCode === "string"
        ? { errorCode: value.errorCode }
        : {}),
      ...(httpStatus !== undefined ? { httpStatus } : {}),
    };
  }
  return { message: String(error) };
}
