import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Cause, Effect, Result } from "effect";

import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import {
  getLocalMcpResponse,
  isSupportedMcpProtocolVersion,
} from "./mcp-discovery";
import {
  copyAllowedRequestHeaders,
  copyAllowedResponseHeaders,
  discardBody,
  readHeader,
  readRequestBody,
  readSourceBody,
  writeText,
} from "./mcp-proxy-http";
import {
  classifySourceActionRequest,
  transformSourceResponse,
  transformSourceSseResponse,
} from "./mcp-source-actions";
import type {
  ProviderExecutionSourceRegistry,
  RegisteredSourceDelta,
} from "./source-registry";

const LOOPBACK_HOST = "127.0.0.1";
const LOOPBACK_PATH = "/mcp";
const DEFAULT_CAPABILITY_TTL_MS = 35 * 60_000;
const ALLOWED_METHODS = new Set(["GET", "POST", "DELETE"]);

function isLoopbackAddress(value: string | undefined): boolean {
  return (
    value === "127.0.0.1" || value === "::1" || value === "::ffff:127.0.0.1"
  );
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized === "localhost"
  );
}

export class ExecutionMcpProxy {
  private readonly capability = randomBytes(32).toString("base64url");
  private readonly expiresAt: number;
  private readonly upstream: URL;
  private server?: Server;
  private revoked = false;
  private port?: number;
  // Last failure of the MCP transport (not of a tool), kept until the run
  // reads it for the failed tool call it caused.
  private transportFailure?: string;

  private constructor(
    private readonly params: {
      executionId: string;
      upstreamMcpUrl: string;
      upstreamAuthorization: string;
      grantedScopes: readonly string[];
      registry: ProviderExecutionSourceRegistry;
      onSourceEffect: (effect: RegisteredSourceDelta) => Promise<void>;
      fetch: typeof fetch;
      now: () => number;
      ttlMs: number;
    },
  ) {
    this.upstream = new URL(params.upstreamMcpUrl);
    const allowedProtocol =
      this.upstream.protocol === "https:" ||
      (this.upstream.protocol === "http:" &&
        isLoopbackHostname(this.upstream.hostname));
    if (
      !allowedProtocol ||
      this.upstream.username ||
      this.upstream.password ||
      this.upstream.search ||
      this.upstream.hash
    ) {
      throw new Error(
        "Provider MCP upstream must be a fixed credential-free HTTPS URL (or loopback HTTP URL)",
      );
    }
    this.expiresAt = params.now() + params.ttlMs;
  }

  static start(params: {
    executionId: string;
    upstreamMcpUrl: string;
    upstreamAuthorization: string;
    grantedScopes: readonly string[];
    registry: ProviderExecutionSourceRegistry;
    onSourceEffect: (effect: RegisteredSourceDelta) => Promise<void>;
    fetch?: typeof fetch;
    now?: () => number;
    ttlMs?: number;
  }): Effect.Effect<ExecutionMcpProxy, unknown> {
    return Effect.try({
      try: () =>
        new ExecutionMcpProxy({
          ...params,
          fetch: params.fetch ?? fetch,
          now: params.now ?? Date.now,
          ttlMs: params.ttlMs ?? DEFAULT_CAPABILITY_TTL_MS,
        }),
      catch: (error) => error,
    }).pipe(Effect.tap((proxy) => proxy.listen()));
  }

  get url(): string {
    if (!this.port) throw new Error("Provider MCP proxy is not listening");
    return `http://${LOOPBACK_HOST}:${this.port}${LOOPBACK_PATH}`;
  }

  get authorizationHeader(): string {
    return `Bearer ${this.capability}`;
  }

  revoke(): void {
    this.revoked = true;
  }

  takeTransportFailure(): string | undefined {
    const failure = this.transportFailure;
    this.transportFailure = undefined;
    return failure;
  }

  private writeTransportFailure(
    response: ServerResponse,
    status: number,
    text: string,
  ): void {
    this.transportFailure = `${text} (HTTP ${status})`;
    writeText(response, status, text);
  }

  readonly close: Effect.Effect<void, unknown> = Effect.callback((resume) => {
    this.revoke();
    const server = this.server;
    this.server = undefined;
    if (!server) return resume(Effect.void);
    server.close((error) => resume(error ? Effect.fail(error) : Effect.void));
    server.closeAllConnections();
  });

  private listen(): Effect.Effect<void, unknown> {
    const server = createServer((request, response) => {
      const disconnected = new AbortController();
      response.once("close", () => {
        if (!response.writableFinished) disconnected.abort();
      });
      const { signal } = disconnected;
      void runRuntimeEffect(this.answer(request, response, signal), {
        signal,
      }).catch((error: unknown) => {
        // The Effect reports its own failures. Only its interruption is left.
        if (!signal.aborted) throw error;
      });
    });
    this.server = server;
    return Effect.callback<void, unknown>((resume) => {
      const fail = (error: unknown) => resume(Effect.fail(error));
      server.once("error", fail);
      server.listen(0, LOOPBACK_HOST, () => {
        server.off("error", fail);
        const address = server.address();
        if (!address || typeof address === "string") {
          return fail(new Error("Provider MCP proxy has no TCP address"));
        }
        this.port = address.port;
        resume(Effect.void);
      });
    });
  }

  private hasValidCapability(request: IncomingMessage): boolean {
    if (
      this.revoked ||
      this.params.now() >= this.expiresAt ||
      !isLoopbackAddress(request.socket.remoteAddress)
    ) {
      return false;
    }
    const authorization = readHeader(request.headers, "authorization");
    if (!authorization) return false;
    const actual = Buffer.from(authorization);
    const expected = Buffer.from(this.authorizationHeader);
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  }

  private answer(
    request: IncomingMessage,
    response: ServerResponse,
    disconnected: AbortSignal,
  ): Effect.Effect<void> {
    return this.reportFailure(
      request,
      response,
      this.handle(request, response, disconnected),
    );
  }

  private reportFailure(
    request: IncomingMessage,
    response: ServerResponse,
    work: Effect.Effect<void, unknown>,
  ): Effect.Effect<void> {
    return work.pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          if (Cause.hasInterruptsOnly(cause)) return;
          const error = Cause.squash(cause);
          console.error("[provider-runtime] mcp_proxy_request_failed", {
            executionId: this.params.executionId,
            method: request.method,
            url: request.url,
            error: error instanceof Error ? error.message : String(error),
          });
          if (!response.headersSent && !response.destroyed) {
            this.writeTransportFailure(
              response,
              502,
              "MCP proxy request failed",
            );
          } else {
            response.destroy();
          }
        }),
      ),
    );
  }

  /** Answers a request that must not reach the upstream or have its body read. */
  private answerWithoutBody(
    request: IncomingMessage,
    response: ServerResponse,
  ): boolean {
    if (!this.hasValidCapability(request)) {
      this.writeTransportFailure(response, 401, "Unauthorized");
      return true;
    }
    if (request.url !== LOOPBACK_PATH) {
      writeText(response, 404, "Not Found");
      return true;
    }
    const method = request.method ?? "";
    if (!ALLOWED_METHODS.has(method)) {
      writeText(response, 405, "Method Not Allowed");
      return true;
    }
    const protocolVersion = readHeader(request.headers, "mcp-protocol-version");
    if (protocolVersion && !isSupportedMcpProtocolVersion(protocolVersion)) {
      writeText(response, 400, "Unsupported MCP protocol version");
      return true;
    }
    if (method === "GET") {
      writeText(response, 405, "MCP notifications stream is not available");
      return true;
    }
    if (method === "DELETE") {
      response.writeHead(200, { "Cache-Control": "no-store" });
      response.end();
      return true;
    }
    if (
      readHeader(request.headers, "content-type")
        ?.split(";", 1)[0]
        ?.trim()
        .toLowerCase() !== "application/json"
    ) {
      writeText(response, 415, "Unsupported Media Type");
      return true;
    }
    return false;
  }

  /** Answers a call that the proxy knows itself, such as the tool list. */
  private answerLocally(
    request: IncomingMessage,
    response: ServerResponse,
    rpcRequest: unknown,
  ): boolean {
    const localResponse = getLocalMcpResponse(
      rpcRequest,
      this.params.grantedScopes,
    );
    if (!localResponse) return false;
    const accept = readHeader(request.headers, "accept") ?? "";
    if (
      !accept.includes("application/json") ||
      !accept.includes("text/event-stream")
    ) {
      writeText(response, 406, "JSON and SSE response types are required");
      return true;
    }
    response.writeHead(localResponse.status, {
      ...(localResponse.body ? { "Content-Type": "application/json" } : {}),
      "Cache-Control": "no-store",
    });
    response.end(
      localResponse.body ? JSON.stringify(localResponse.body) : undefined,
    );
    return true;
  }

  private handle(
    request: IncomingMessage,
    response: ServerResponse,
    disconnected: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (this.answerWithoutBody(request, response)) return;
      const read = yield* Effect.result(readRequestBody(request));
      if (Result.isFailure(read)) {
        writeText(response, 413, "Payload Too Large");
        return;
      }
      const body = read.success;
      const parsed = yield* Effect.result(
        Effect.try({
          try: () => {
            const rpcRequest: unknown = JSON.parse(body.toString("utf8"));
            return {
              rpcRequest,
              kind: classifySourceActionRequest(rpcRequest),
            };
          },
          catch: (error) => error,
        }),
      );
      if (Result.isFailure(parsed)) {
        writeText(response, 400, "Invalid JSON-RPC request");
        return;
      }
      const { rpcRequest, kind } = parsed.success;
      if (this.answerLocally(request, response, rpcRequest)) return;
      if (kind === "source_batch") {
        writeText(
          response,
          400,
          "Batched source-producing MCP actions are not supported",
        );
        return;
      }
      if (response.destroyed) return;
      if (kind === "single_source") {
        // An accepted source action must finish so its effects can be recorded.
        // Its report is part of it, because the client can be gone by then.
        yield* Effect.uninterruptible(
          this.reportFailure(
            request,
            response,
            this.forwardSourceAction(request, response, body),
          ),
        );
        return;
      }
      yield* this.forwardCall(request, response, body, disconnected);
    });
  }

  /** Returns nothing when the failure is already in the response. */
  private requestUpstream(params: {
    request: IncomingMessage;
    response: ServerResponse;
    body: Buffer;
    signal?: AbortSignal;
  }): Effect.Effect<Response | undefined, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { request, response } = params;
      const upstreamResponse = yield* Effect.tryPromise({
        try: () =>
          this.params.fetch(this.upstream, {
            method: request.method,
            headers: copyAllowedRequestHeaders(
              request.headers,
              this.upstream,
              this.params.upstreamAuthorization,
            ),
            body: params.body,
            redirect: "manual",
            // Bound to the connection, because it must also end a body that
            // still arrives after this step.
            signal: params.signal,
          }),
        catch: (error) => error,
      });
      if (upstreamResponse.ok) return upstreamResponse;
      const { status } = upstreamResponse;
      if (status >= 300 && status < 400) {
        yield* discardBody(upstreamResponse);
        this.writeTransportFailure(
          response,
          502,
          "MCP upstream redirect rejected",
        );
        return undefined;
      }
      console.error("[provider-runtime] mcp_proxy_upstream_failed", {
        executionId: this.params.executionId,
        status,
      });
      yield* discardBody(upstreamResponse);
      this.writeTransportFailure(response, status, "MCP upstream failed");
      return undefined;
    });
  }

  private forwardCall(
    request: IncomingMessage,
    response: ServerResponse,
    body: Buffer,
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const upstreamResponse = yield* this.requestUpstream({
        request,
        response,
        body,
        signal,
      });
      if (!upstreamResponse) return;
      response.writeHead(
        upstreamResponse.status,
        copyAllowedResponseHeaders(upstreamResponse),
      );
      if (!upstreamResponse.body) {
        response.end();
        return;
      }
      const upstreamBody = Readable.fromWeb(upstreamResponse.body);
      upstreamBody.once("error", () => {
        // Pipeline also destroys the upstream body when the client disconnects.
        if (!response.destroyed) {
          this.transportFailure = "MCP upstream response stream failed";
        }
      });
      yield* Effect.tryPromise({
        try: () => pipeline(upstreamBody, response, { signal }),
        catch: (error) => error,
      });
    });
  }

  private forwardSourceAction(
    request: IncomingMessage,
    response: ServerResponse,
    body: Buffer,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const upstreamResponse = yield* this.requestUpstream({
        request,
        response,
        body,
      });
      if (!upstreamResponse) return;
      const contentType = upstreamResponse.headers.get("content-type") ?? "";
      const mediaType = contentType.split(";", 1)[0]?.trim().toLowerCase();
      if (
        mediaType !== "application/json" &&
        mediaType !== "text/event-stream"
      ) {
        yield* discardBody(upstreamResponse);
        this.writeTransportFailure(
          response,
          502,
          "MCP upstream source response unsupported",
        );
        return;
      }
      const buffer = yield* readSourceBody(upstreamResponse);
      if (!buffer) {
        this.writeTransportFailure(
          response,
          502,
          "MCP upstream response too large",
        );
        return;
      }
      const publicBody = yield* this.recordSources(
        buffer.toString("utf8"),
        mediaType,
      );
      if (response.destroyed) return;
      response.writeHead(upstreamResponse.status, {
        ...copyAllowedResponseHeaders(upstreamResponse),
        "Content-Type": contentType,
        "Content-Length": Buffer.byteLength(publicBody),
      });
      response.end(publicBody);
    });
  }

  /** Registers the sources of a result, and returns what the agent may see. */
  private recordSources(
    body: string,
    mediaType: "application/json" | "text/event-stream",
  ): Effect.Effect<string, unknown> {
    const { registry } = this.params;
    return Effect.gen({ self: this }, function* () {
      if (mediaType === "text/event-stream") {
        const transformed = yield* transformSourceSseResponse(body, registry);
        for (const effect of transformed.effects) {
          yield* this.reportSourceEffect(effect);
        }
        return transformed.body;
      }
      const parsed = yield* Effect.try({
        try: () => JSON.parse(body) as unknown,
        catch: (error) => error,
      });
      const transformed = yield* transformSourceResponse(parsed, registry);
      if (transformed.effect) {
        yield* this.reportSourceEffect(transformed.effect);
      }
      return JSON.stringify(transformed.body);
    });
  }

  private reportSourceEffect(
    effect: RegisteredSourceDelta,
  ): Effect.Effect<void, unknown> {
    return Effect.tryPromise({
      try: () => this.params.onSourceEffect(effect),
      catch: (error) => error,
    });
  }
}
