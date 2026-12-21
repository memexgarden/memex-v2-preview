import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { Duplex } from "node:stream";
import * as project from "./project.ts";

interface ResetApplicationOptions {
  accountMode?: "singleOwner" | "openSignUp";
}

interface E2EApplication {
  fetch(request: Request): Promise<Response>;
  /**
   * Take an HTTP upgrade, such as a WebSocket, on any path. Without it, the
   * harness refuses each upgrade. A reset and the shutdown destroy the
   * upgraded sockets before they close the application that took them.
   */
  upgrade?(request: IncomingMessage, socket: Duplex, head: Buffer): void;
  close(): Promise<void>;
}

interface E2EApplicationFactory {
  create(options?: ResetApplicationOptions): Promise<E2EApplication>;
}

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("Give the allocated E2E app port.");
}
const origin = `http://127.0.0.1:${port}`;
const build = path.resolve(
  process.env.E2E_APP_ROOT ?? process.cwd(),
  "client/.e2e-build",
);

async function loadFactory(): Promise<E2EApplicationFactory> {
  const adapter = project as Partial<{
    createApplicationFactory: (
      origin: string,
    ) => Promise<E2EApplicationFactory>;
    createApplication: (origin: string) => Promise<E2EApplication>;
  }>;
  if (typeof adapter.createApplicationFactory === "function") {
    return adapter.createApplicationFactory(origin);
  }
  if (typeof adapter.createApplication === "function") {
    const createLegacy = adapter.createApplication;
    return {
      create: (options?: ResetApplicationOptions) => {
        if (options?.accountMode !== undefined) {
          throw new Error(
            `testing/e2e/project.ts must export createApplicationFactory to support reset option accountMode="${options.accountMode}".`,
          );
        }
        return createLegacy(origin);
      },
    };
  }
  throw new Error(
    "testing/e2e/project.ts must export createApplicationFactory or createApplication.",
  );
}

const factory = await loadFactory();
let application = await factory.create();
let resetQueue = Promise.resolve();
let pendingReset: Promise<void> | null = null;
let activeRequests = 0;
let drainWaiters: (() => void)[] = [];
const upgradedSockets = new Set<Duplex>();

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
};

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function parseResetOptions(raw: Buffer): ResetApplicationOptions | null {
  if (raw.length === 0) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString("utf8"));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const accountMode = (parsed as Record<string, unknown>).accountMode;
  if (
    accountMode !== undefined &&
    accountMode !== "singleOwner" &&
    accountMode !== "openSignUp"
  ) {
    return null;
  }
  return accountMode ? { accountMode } : {};
}

function waitForActiveRequests(): Promise<void> {
  if (activeRequests === 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    drainWaiters.push(resolve);
  });
}

function releaseActiveRequest(): void {
  activeRequests -= 1;
  if (activeRequests === 0 && drainWaiters.length > 0) {
    const waiters = drainWaiters;
    drainWaiters = [];
    for (const resolve of waiters) {
      resolve();
    }
  }
}

async function resetApplication(
  options: ResetApplicationOptions,
): Promise<void> {
  let releaseGate!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });
  pendingReset = gate;
  try {
    await waitForActiveRequests();
    const next = await factory.create(options);
    const previous = application;
    application = next;
    // An open WebSocket of the last test belongs to the previous
    // application, and its close can wait for the socket.
    destroyUpgradedSockets();
    await previous.close();
  } finally {
    if (pendingReset === gate) {
      pendingReset = null;
    }
    releaseGate();
  }
}

async function enqueueReset(options: ResetApplicationOptions): Promise<void> {
  // Recover the chain after a failed reset so later tests can still reset.
  const current = resetQueue
    .catch(() => undefined)
    .then(() => resetApplication(options));
  resetQueue = current;
  await current;
}

function destroyUpgradedSockets(): void {
  for (const socket of upgradedSockets) {
    socket.destroy();
  }
  upgradedSockets.clear();
}

async function upgrade(
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
): Promise<void> {
  for (;;) {
    const wait = pendingReset;
    if (!wait) {
      break;
    }
    await wait;
  }
  if (closing || socket.destroyed) {
    socket.destroy();
    return;
  }
  if (!application.upgrade) {
    socket.end(
      "HTTP/1.1 501 Not Implemented\r\nconnection: close\r\ncontent-length: 0\r\n\r\n",
    );
    return;
  }
  upgradedSockets.add(socket);
  socket.once("close", () => upgradedSockets.delete(socket));
  application.upgrade(request, socket, head);
}

async function respond(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url ?? "/", origin);
  if (url.pathname === "/__e2e/reset" && request.method === "POST") {
    const options = parseResetOptions(await readBody(request));
    if (!options) {
      response.writeHead(400).end("Invalid E2E reset options.");
      return;
    }
    await enqueueReset(options);
    response.writeHead(204).end();
    return;
  }
  if (url.pathname.startsWith("/api/") || url.pathname === "/health") {
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (value !== undefined) {
        headers.set(name, String(value));
      }
    }
    const body = await readBody(request);
    for (;;) {
      const wait = pendingReset;
      if (!wait) {
        break;
      }
      await wait;
    }
    activeRequests += 1;
    let result: Response;
    try {
      result = await application.fetch(
        new Request(url, {
          method: request.method ?? "GET",
          headers,
          ...(body.length ? { body } : {}),
        }),
      );
    } finally {
      releaseActiveRequest();
    }
    response.statusCode = result.status;
    result.headers.forEach((value, name) => {
      if (name !== "set-cookie") {
        response.setHeader(name, value);
      }
    });
    const cookies = result.headers.getSetCookie();
    if (cookies.length) {
      response.setHeader("set-cookie", cookies);
    }
    response.end(Buffer.from(await result.arrayBuffer()));
    return;
  }
  let file = path.resolve(build, `.${decodeURIComponent(url.pathname)}`);
  if (file !== build && !file.startsWith(`${build}${path.sep}`)) {
    response.writeHead(403).end();
    return;
  }
  const found = await stat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  });
  if (!found?.isFile()) {
    if (path.extname(url.pathname)) {
      response.writeHead(404).end();
      return;
    }
    file = path.join(build, "index.html");
  }
  response.setHeader(
    "content-type",
    contentTypes[path.extname(file)] ?? "application/octet-stream",
  );
  response.end(await readFile(file));
}

let closing = false;
const server = createServer((request, response) => {
  void respond(request, response).catch((error: unknown) => {
    console.error(error);
    if (!response.headersSent) {
      response.statusCode = 500;
    }
    response.end("E2E app request failed");
  });
});
server.on("upgrade", (request, socket, head) => {
  socket.on("error", () => socket.destroy());
  void upgrade(request, socket, head).catch((error: unknown) => {
    console.error(error);
    socket.destroy();
  });
});
try {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
} catch (error) {
  await application.close();
  throw error;
}
if (process.send) {
  // A forked benchmark owns the process. Close its database even if the
  // parent disappears, then exit without waiting for library timers.
  process.once("disconnect", () => {
    void close().then(
      () => process.exit(0),
      (error: unknown) => {
        console.error(error);
        process.exit(1);
      },
    );
  });
  process.send("listening");
}
async function close() {
  if (closing) {
    return;
  }
  closing = true;
  try {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
      // `closeAllConnections` leaves out the sockets after an upgrade.
      destroyUpgradedSockets();
    });
  } finally {
    await resetQueue.catch(() => undefined);
    await waitForActiveRequests();
    await application.close();
  }
}
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    void close().catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
  });
}
