import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import http, {
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { connect, type AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { onTestFinished } from "vitest";
import { createStorageGatewayServer } from "../../../../services/railway/storage-gateway/server.mjs";

const entryPoint = fileURLToPath(
  new URL(
    "../../../../services/railway/storage-gateway/server.mjs",
    import.meta.url,
  ),
);
const coreEntryPoint = fileURLToPath(
  new URL("../../../../launcher/core.mjs", import.meta.url),
);
const gatewaySecret = randomUUID();
const callerKey = randomUUID();
const bucket = "memex-test";

export type Received = {
  method: string;
  path: string;
  request: IncomingMessage;
  response: ServerResponse;
  closed: Promise<unknown>;
};

type Answer = (received: Received) => unknown;

async function listen(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(async () => {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/**
 * The object store and the background workers are outside services. Their
 * doubles speak the real HTTP protocol, so the gateway keeps its S3 client.
 */
async function startDouble(answer: Answer) {
  const received: Received[] = [];
  const waiting = new Set<() => void>();
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://double.invalid");
    const entry: Received = {
      method: request.method ?? "",
      path: decodeURIComponent(url.pathname) + url.search,
      request,
      response,
      closed: once(response, "close"),
    };
    received.push(entry);
    for (const wake of waiting) wake();
    void answer(entry);
  });
  return {
    origin: await listen(server),
    received,
    /** The first request that matches, also when it still has to come. */
    async next(matches: (entry: Received) => boolean): Promise<Received> {
      for (;;) {
        const entry = received.find(matches);
        if (entry) return entry;
        await new Promise<void>((resolve) => {
          const wake = () => {
            waiting.delete(wake);
            resolve();
          };
          waiting.add(wake);
        });
      }
    },
  };
}

async function readBytes(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

export type StoredObject = { body: Buffer; type: string };

/** `hold` keeps a request open: the test answers it, or nobody does. */
export async function startGateway(
  options: {
    hold?: (entry: Pick<Received, "method" | "path">) => boolean;
    answerWorker?: (payload: Record<string, unknown>) => {
      status: number;
      body: unknown;
    };
    /** `core` is the process of a self-hosted server that has the gateway. */
    asProcess?: true | "core";
  } = {},
) {
  const objects = new Map<string, StoredObject>();
  const quota: Record<string, unknown>[] = [];

  async function answerStore({ method, path, request, response }: Received) {
    const url = new URL(path, "http://double.invalid");
    const key = url.pathname.slice(`/${bucket}/`.length);
    if (options.hold?.({ method, path })) {
      request.resume();
      return;
    }
    const object = objects.get(key);
    if (method === "PUT") {
      const body = await readBytes(request).catch(() => null);
      if (!body) return;
      objects.set(key, { body, type: request.headers["content-type"] ?? "" });
      response.writeHead(200, { etag: '"stored"' }).end();
    } else if (method === "DELETE") {
      objects.delete(key);
      response.writeHead(204).end();
    } else if (!object) {
      response.writeHead(404).end();
    } else {
      response.writeHead(200, {
        "content-type": object.type,
        "content-length": object.body.length,
        etag: '"stored"',
      });
      response.end(method === "HEAD" ? undefined : object.body);
    }
  }

  const store = await startDouble(answerStore);
  const worker = await startDouble(async ({ method, path, ...entry }) => {
    if (options.hold?.({ method, path })) return;
    const payload = JSON.parse((await readBytes(entry.request)).toString());
    if (path === "/internal/storage-quota") quota.push(payload);
    const answer = options.answerWorker?.(payload) ?? {
      status: 200,
      body: { status: payload.action === "finish" ? "finished" : "reserved" },
    };
    entry.response
      .writeHead(answer.status, { "content-type": "application/json" })
      .end(JSON.stringify(answer.body));
  });

  const env = {
    MEMEX_STORAGE_SIGNING_KEY: randomUUID(),
    STORAGE_GATEWAY_SECRET: gatewaySecret,
    MEMEX_STORAGE_CALLER_HASHES: JSON.stringify({
      [createHash("sha256").update(callerKey).digest("hex")]: "admin",
    }),
    MEMEX_S3_ENDPOINT: store.origin,
    MEMEX_S3_REGION: "us-east-1",
    MEMEX_S3_BUCKET: bucket,
    MEMEX_S3_ACCESS_KEY_ID: "test",
    MEMEX_S3_SECRET_ACCESS_KEY: randomUUID(),
    MEMEX_S3_FORCE_PATH_STYLE: "true",
    BACKGROUND_WORKERS_URL: worker.origin,
    MEMEX_STORAGE_WORKER_TOKEN: randomUUID(),
  };
  const started = options.asProcess
    ? await startProcess(env, options.asProcess === "core")
    : { origin: await listen(createStorageGatewayServer(env)) };

  return {
    ...started,
    /** One connection whose requests do not wait for the answers before them. */
    openPipeline() {
      const { hostname, port } = new URL(started.origin);
      const socket = connect(Number(port), hostname);
      onTestFinished(() => void socket.destroy());
      let answers = "";
      socket.on("data", (chunk) => (answers += chunk.toString("latin1")));
      socket.on("error", () => undefined);
      return {
        get(path: string) {
          socket.write(
            [
              `GET /api/v1/storage${path} HTTP/1.1`,
              "Host: gateway.invalid",
              `Authorization: Bearer ${callerKey}`,
              `x-memex-storage-gateway-secret: ${gatewaySecret}`,
              "\r\n",
            ].join("\r\n"),
          );
        },
        /** Everything that the gateway sent until the connection closed. */
        closed: once(socket, "close").then(() => answers),
      };
    },
    objects,
    quota,
    store,
    worker,
    request(
      method: string,
      path: string,
      init: {
        headers?: Record<string, string | number>;
        agent?: http.Agent;
      } = {},
    ) {
      const request = http.request(started.origin, {
        method,
        path: path.startsWith("//") ? path : `/api/v1/storage${path}`,
        agent: init.agent ?? false,
        headers: {
          authorization: `Bearer ${callerKey}`,
          "x-memex-storage-gateway-secret": gatewaySecret,
          ...init.headers,
        },
      });
      // A client that leaves on purpose gets a connection error.
      request.on("error", () => undefined);
      return request;
    },
    async send(
      method: string,
      path: string,
      init: {
        headers?: Record<string, string | number>;
        body?: Buffer | string;
        agent?: http.Agent;
      } = {},
    ) {
      const request = this.request(method, path, init);
      request.end(init.body);
      const [response] = (await once(request, "response")) as [IncomingMessage];
      const body = await readBytes(response);
      return { status: response.statusCode, headers: response.headers, body };
    },
  };
}

async function startProcess(env: Record<string, string>, inCore: boolean) {
  const reserved = http.createServer().listen(0, "127.0.0.1");
  await once(reserved, "listening");
  const { port } = reserved.address() as AddressInfo;
  reserved.close();
  await once(reserved, "close");
  const processEnv = inCore
    ? {
        MEMEX_CORE_ENABLE_AUTH: "false",
        MEMEX_CORE_ENABLE_FUNCTIONS: "false",
        MEMEX_CORE_STORAGE_ENTRY: entryPoint,
        MEMEX_CORE_STORAGE_PORT: String(port),
      }
    : { PORT: String(port) };
  const child = spawn(
    process.execPath,
    [inCore ? coreEntryPoint : entryPoint],
    {
      env: {
        ...env,
        ...processEnv,
        PATH: process.env.PATH,
        HOST: "127.0.0.1",
      },
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  const exited = once(child, "exit").then(([code]) => code as number | null);
  onTestFinished(async () => {
    child.kill("SIGKILL");
    await exited;
  });
  let log = "";
  child.stderr.on("data", (chunk) => (log += chunk));
  const origin = `http://127.0.0.1:${port}`;
  for (;;) {
    const ready = await fetch(`${origin}/healthz`).catch(() => null);
    if (ready?.ok) break;
    if (child.exitCode !== null) throw new Error(`The gateway stopped: ${log}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return {
    origin,
    exited,
    stop: () => child.kill("SIGTERM"),
    readLog: () => log,
  };
}
