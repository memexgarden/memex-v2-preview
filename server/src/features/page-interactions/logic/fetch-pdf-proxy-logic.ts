import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { PdfSourceFetchError } from "../utils/pdf-source-fetch-error";
import type { PageInteractionsServiceInterface } from "../services/types";

const REQUEST_TIMEOUT_MS = 20_000;
const MAX_PDF_CONTENT_LENGTH_BYTES = 150 * 1024 * 1024;
const PDF_MAGIC_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]); // "%PDF-"

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "0.0.0.0",
  "127.0.0.1",
  "::1",
  "[::1]",
  "10.0.2.2",
  "host.docker.internal",
  "metadata.google.internal",
  "kubernetes.default.svc",
  "kubernetes.default.svc.cluster.local",
]);

function isLikelyIpv4Address(hostname: string): boolean {
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname);
}

function isLikelyIpv6Address(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, "");
  return normalized.includes(":");
}

function isPrivateIpv4Address(hostname: string): boolean {
  const parts = hostname.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((part) => Number.isNaN(part))) {
    return false;
  }

  const [a, b] = parts;
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function isPrivateIpv6Address(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    normalized === "::1" ||
    normalized.startsWith("fe80:") ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd")
  );
}

function isBlockedPdfSourceUrl(url: URL): boolean {
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return true;
  }

  const hostname = url.hostname.toLowerCase().trim();
  if (!hostname) {
    return true;
  }
  if (BLOCKED_HOSTNAMES.has(hostname)) {
    return true;
  }
  if (hostname.endsWith(".local")) {
    return true;
  }

  if (isLikelyIpv4Address(hostname) && isPrivateIpv4Address(hostname)) {
    return true;
  }
  if (isLikelyIpv6Address(hostname) && isPrivateIpv6Address(hostname)) {
    return true;
  }

  return false;
}

export function resolveAndValidatePdfProxyUrl(rawUrl: string): URL {
  const normalized = rawUrl.trim();
  if (!normalized) {
    throw new Error('Missing "url" query parameter');
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error("Invalid PDF source URL");
  }

  if (isBlockedPdfSourceUrl(parsed)) {
    throw new Error("Blocked PDF source URL");
  }

  return parsed;
}

function isPdfLikeContentType(contentType: string | null): boolean {
  const normalized = contentType?.toLowerCase() ?? "";
  return (
    normalized.includes("application/pdf") ||
    normalized.includes("application/octet-stream") ||
    normalized.includes("binary/octet-stream")
  );
}

function shouldInspectPdfMagicBytes(rangeHeader: string | null): boolean {
  if (!rangeHeader) {
    return true;
  }

  const match = rangeHeader.match(/bytes\s*=\s*(\d+)-/i);
  if (!match) {
    return true;
  }

  const startByte = Number.parseInt(match[1], 10);
  return !Number.isNaN(startByte) && startByte === 0;
}

function readLeadingBytes(
  body: ReadableStream<Uint8Array>,
  byteCount: number,
): Effect.Effect<Uint8Array, unknown> {
  return Effect.acquireUseRelease(
    Effect.sync(() => body.getReader()),
    (reader) =>
      Effect.gen(function* () {
        const output = new Uint8Array(byteCount);
        let length = 0;
        while (length < byteCount) {
          const { done, value } = yield* Effect.tryPromise({
            try: () => reader.read(),
            catch: (error) => error,
          });
          if (done) break;
          const chunk = value.subarray(0, byteCount - length);
          output.set(chunk, length);
          length += chunk.byteLength;
        }
        return output.subarray(0, length);
      }),
    (reader) =>
      Effect.sync(() => {
        // No wait: the cancel settles only after the other branch closes.
        reader.cancel().catch(() => undefined);
      }),
  );
}

function startsWithPdfMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PDF_MAGIC_BYTES.byteLength) {
    return false;
  }
  for (let index = 0; index < PDF_MAGIC_BYTES.byteLength; index += 1) {
    if (bytes[index] !== PDF_MAGIC_BYTES[index]) {
      return false;
    }
  }
  return true;
}

function validatePdfResponse(
  response: Response,
  rangeHeader: string | null,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    if (response.status !== 200 && response.status !== 206) {
      return yield* Effect.fail(
        new PdfSourceFetchError(
          502,
          `PDF source request failed with status ${response.status}`,
        ),
      );
    }

    const contentLength = Number.parseInt(
      response.headers.get("content-length") ?? "",
      10,
    );
    if (contentLength > MAX_PDF_CONTENT_LENGTH_BYTES) {
      return yield* Effect.fail(
        new PdfSourceFetchError(413, "PDF source is too large to proxy"),
      );
    }

    if (!isPdfLikeContentType(response.headers.get("content-type"))) {
      return yield* Effect.fail(
        new PdfSourceFetchError(
          415,
          "Upstream response is not a supported PDF content type",
        ),
      );
    }

    // An upstream may ignore Range and answer 200, so only a real partial
    // response can skip the check, and it must describe the range it returned.
    if (response.status === 206 && !shouldInspectPdfMagicBytes(rangeHeader)) {
      if (
        !/^bytes\s+\d+-\d+\/(?:\d+|\*)$/i.test(
          response.headers.get("content-range") ?? "",
        )
      ) {
        return yield* Effect.fail(
          new PdfSourceFetchError(415, "Upstream range response is invalid"),
        );
      }
      return;
    }

    const { body } = response.clone();
    const leadingBytes = body
      ? yield* readLeadingBytes(body, PDF_MAGIC_BYTES.byteLength)
      : new Uint8Array();
    if (!startsWithPdfMagicBytes(leadingBytes)) {
      return yield* Effect.fail(
        new PdfSourceFetchError(415, "Upstream content is not a PDF"),
      );
    }
  });
}

function fetchValidatedPdfSourceResponse(params: {
  sourceUrl: URL;
  rangeHeader: string | null;
  service: PageInteractionsServiceInterface;
}): Effect.Effect<{ response: Response; sourceUrl: URL }, unknown> {
  return Effect.gen(function* () {
    const response = yield* params.service.fetchPdfSource({
      url: params.sourceUrl.toString(),
      rangeHeader: params.rangeHeader,
      timeoutMs: REQUEST_TIMEOUT_MS,
      maxResponseBytes: MAX_PDF_CONTENT_LENGTH_BYTES,
    });

    yield* validatePdfResponse(response, params.rangeHeader).pipe(
      Effect.onError(() =>
        Effect.sync(() => {
          response.body?.cancel().catch(() => undefined);
        }),
      ),
    );

    return { response, sourceUrl: params.sourceUrl };
  });
}

type FetchPdfProxyLogicDeps = { service: PageInteractionsServiceInterface };

export class FetchPdfProxyLogic extends Logic<
  FetchPdfProxyLogicDeps,
  Record<string, never>
> {
  constructor(deps: FetchPdfProxyLogicDeps) {
    super({ deps, initialState: {} });
  }

  execute(input: { sourceUrl: URL; rangeHeader: string | null }) {
    return fetchValidatedPdfSourceResponse({
      ...input,
      service: this.deps.service,
    });
  }
}
