export interface ExternalHttpCapture {
  provenance: {
    source: string;
    provider: string;
    capturedAt: string;
    redactions: readonly string[];
  };
  request: {
    method: string;
    url: string;
    headers: Record<string, string>;
    body: string | null;
  };
  outcome:
    | {
        type: "response";
        status: number;
        headers: Record<string, string>;
        body: string | null;
      }
    | { type: "network-error"; message: string };
}

const REDACTED = "[REDACTED]";
const PRIVATE_HEADER =
  /^(?:authorization|proxy-authorization|cookie|set-cookie)$|api[-_]?key|token|secret|password/i;
const PRIVATE_QUERY =
  /^(?:key|auth)$|api[-_]?key|token|secret|password|signature/i;

function isHeaderRecord(value: unknown): value is Record<string, string> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === "string")
  );
}

function isRawBody(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function captureUrl(value: string): string {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.hash ||
    [...url.searchParams.keys()].some((key) => PRIVATE_QUERY.test(key))
  ) {
    throw new Error(
      "External HTTP capture URL must not contain credentials or fragments",
    );
  }
  return url.href;
}

function captureHeaders(
  values: Record<string, string>,
  redactions: readonly string[],
  side: "request" | "response",
): Headers {
  const headers = new Headers(values);
  for (const [name, value] of headers) {
    if (
      PRIVATE_HEADER.test(name) &&
      (value !== REDACTED || !redactions.includes(`${side}.headers.${name}`))
    ) {
      throw new Error(
        "External HTTP capture has an unredacted credential header",
      );
    }
  }
  return headers;
}

export function createExternalHttpReplay(
  captures: readonly ExternalHttpCapture[],
) {
  if (!captures.length) {
    throw new Error("External HTTP replay requires at least one capture");
  }
  const exchanges = structuredClone(captures).map((capture) => {
    const provenance = capture.provenance;
    if (
      typeof provenance?.source !== "string" ||
      !provenance.source.trim() ||
      typeof provenance.provider !== "string" ||
      !provenance.provider.trim() ||
      typeof provenance.capturedAt !== "string" ||
      !Number.isFinite(Date.parse(provenance.capturedAt)) ||
      !Array.isArray(provenance.redactions) ||
      !provenance.redactions.every((entry) => typeof entry === "string")
    ) {
      throw new Error(
        "External HTTP capture requires source, provider, time, and redaction provenance",
      );
    }
    if (
      typeof capture.request?.method !== "string" ||
      !capture.request.method.trim() ||
      typeof capture.request.url !== "string" ||
      !isHeaderRecord(capture.request.headers) ||
      !isRawBody(capture.request.body)
    ) {
      throw new Error("External HTTP capture has no valid raw request");
    }
    const url = captureUrl(capture.request.url);
    const headers = captureHeaders(
      capture.request.headers,
      provenance.redactions,
      "request",
    );
    const request = new Request(url, {
      method: capture.request.method,
      headers,
      body: capture.request.body,
    });
    if (capture.outcome?.type === "response") {
      if (
        !Number.isInteger(capture.outcome.status) ||
        !isHeaderRecord(capture.outcome.headers) ||
        !isRawBody(capture.outcome.body)
      ) {
        throw new Error("External HTTP capture has no valid raw response");
      }
      const responseHeaders = captureHeaders(
        capture.outcome.headers,
        provenance.redactions,
        "response",
      );
      const response = new Response(capture.outcome.body, {
        status: capture.outcome.status,
        headers: responseHeaders,
      });
      return { capture, request, response };
    }
    if (
      capture.outcome?.type !== "network-error" ||
      typeof capture.outcome.message !== "string" ||
      !capture.outcome.message.trim()
    ) {
      throw new Error("External HTTP capture has no valid transport outcome");
    }
    return { capture, request, response: null };
  });

  let cursor = 0;
  let pending = 0;
  let failure: unknown;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (failure !== undefined) {
      throw failure;
    }
    pending += 1;
    let exchange: (typeof exchanges)[number];
    try {
      const request = new Request(input, init);
      request.signal.throwIfAborted();
      const next = exchanges[cursor];
      if (!next) {
        throw new Error("Unexpected external HTTP request: captures exhausted");
      }
      exchange = next;
      cursor += 1;
      const body = request.body === null ? null : await request.text();
      request.signal.throwIfAborted();
      const headersMatch = [...exchange.request.headers].every(
        ([name, value]) =>
          value === REDACTED
            ? request.headers.has(name)
            : request.headers.get(name) === value,
      );
      if (
        request.method !== exchange.request.method ||
        request.url !== exchange.request.url ||
        body !== exchange.capture.request.body ||
        !headersMatch
      ) {
        throw new Error(
          `External HTTP request does not match capture ${cursor}`,
        );
      }
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      pending -= 1;
    }
    if (exchange.capture.outcome.type === "network-error") {
      throw new TypeError(exchange.capture.outcome.message);
    }
    // Each exchange answers one time. A clone could not end `body.cancel()`.
    return exchange.response!;
  };

  return {
    fetch,
    assertExhausted() {
      if (failure !== undefined) {
        throw failure;
      }
      if (pending || cursor !== exchanges.length) {
        throw new Error(
          `External HTTP replay incomplete: ${cursor}/${exchanges.length} consumed, ${pending} pending`,
        );
      }
    },
  };
}
