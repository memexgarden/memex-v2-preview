import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { runHandlerEffect } from "../../core/handlers/handler-effect";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import {
  FetchPdfProxyLogic,
  fetchValidatedPdfSourceBytes,
  resolveAndValidatePdfProxyUrl,
} from "../logic/fetch-pdf-proxy-logic";

import { PdfSourceFetchError } from "../utils/pdf-source-fetch-error";

export { FetchPdfProxyLogic, fetchValidatedPdfSourceBytes };

function buildJsonErrorResponse(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function buildForwardedResponseHeaders(params: {
  response: Response;
  sourceUrl: string;
}): Headers {
  const headers = new Headers();
  const copyableHeaders = [
    "content-type",
    "content-length",
    "accept-ranges",
    "content-range",
    "cache-control",
    "etag",
    "last-modified",
    "expires",
    "content-disposition",
  ];

  for (const headerName of copyableHeaders) {
    const value = params.response.headers.get(headerName);
    if (value) {
      headers.set(headerName, value);
    }
  }

  headers.set("X-Content-Type-Options", "nosniff");
  headers.set(
    "X-Pdf-Proxy-Source-Url",
    params.response.url || params.sourceUrl,
  );
  headers.append("Vary", "Range");
  return headers;
}

export async function fetchPdfProxy(
  _input: unknown,
  deps: FunctionHandlerDeps,
): Promise<Response> {
  const request = deps.request;

  if (request.method !== "GET") {
    return buildJsonErrorResponse(405, "Method not allowed");
  }

  const requestUrl = new URL(request.url);
  const rawPdfSourceUrl = requestUrl.searchParams.get("url") ?? "";

  let pdfSourceUrl: URL;
  let upstreamResponse: Response;
  try {
    const sourceUrl = resolveAndValidatePdfProxyUrl(rawPdfSourceUrl);
    const result = await runHandlerEffect(
      deps.pageInteractionsRuntimeWorkflow.fetchPdfProxy({
        sourceUrl,
        rangeHeader: request.headers.get("range"),
      }),
      request,
    );
    pdfSourceUrl = result.sourceUrl;
    upstreamResponse = result.response;
  } catch (error) {
    if (error instanceof RequestCancelledError) {
      throw error;
    }
    if (error instanceof PdfSourceFetchError) {
      return buildJsonErrorResponse(error.status, error.message);
    }
    return buildJsonErrorResponse(
      400,
      error instanceof Error ? error.message : "Invalid PDF source URL",
    );
  }

  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers: buildForwardedResponseHeaders({
      response: upstreamResponse,
      sourceUrl: pdfSourceUrl.toString(),
    }),
  });
}

export const fetchPdfProxyOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  anonymousAccessAllowed: true,
  skipBodyParsing: true,
};
