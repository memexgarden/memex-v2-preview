import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function waitForHealth(url: string): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${url}/health`);
      if (response.ok) {
        return await response.text();
      }
    } catch {
      // Server still booting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Server at ${url} did not become healthy.`);
}

async function startFixtureServer(
  t: TestContext,
  projectSource: string,
): Promise<{ url: string }> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "e2e-start-app-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, "testing/e2e"), { recursive: true });
  mkdirSync(path.join(dir, "client/.e2e-build"), { recursive: true });
  cpSync(
    new URL("../testing/e2e/start-app.ts", import.meta.url),
    path.join(dir, "testing/e2e/start-app.ts"),
  );
  writeFileSync(path.join(dir, "testing/e2e/project.ts"), projectSource);
  writeFileSync(path.join(dir, "client/.e2e-build/index.html"), "<h1>ok</h1>");

  const port = await freePort();
  const child = spawn(
    process.execPath,
    [path.join(dir, "testing/e2e/start-app.ts"), String(port)],
    {
      cwd: dir,
      env: { ...process.env, E2E_APP_ROOT: dir },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
    }
  });
  const url = `http://127.0.0.1:${port}`;
  await waitForHealth(url);
  return { url };
}

test("starts with a legacy project.ts that exports only createApplication and recovers after failed reset", async (t) => {
  const { url } = await startFixtureServer(
    t,
    `let count = 0;
export async function createApplication() {
  count += 1;
  if (count === 2) {
    throw new Error("Simulated transient reset failure");
  }
  const instance = count;
  return {
    async fetch(request) {
      if (new URL(request.url).pathname === "/health") {
        return new Response("instance-" + instance);
      }
      return new Response("not found", { status: 404 });
    },
    async close() {},
  };
}
`,
  );

  assert.equal(await (await fetch(`${url}/health`)).text(), "instance-1");
  const failed = await fetch(`${url}/__e2e/reset`, { method: "POST" });
  assert.equal(failed.status, 500);
  assert.equal(await (await fetch(`${url}/health`)).text(), "instance-1");

  const unsupported = await fetch(`${url}/__e2e/reset`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ accountMode: "openSignUp" }),
  });
  assert.equal(unsupported.status, 500);
  assert.equal(await (await fetch(`${url}/health`)).text(), "instance-1");

  const recovered = await fetch(`${url}/__e2e/reset`, { method: "POST" });
  assert.equal(recovered.status, 204);
  assert.equal(await (await fetch(`${url}/health`)).text(), "instance-3");
});

interface UpgradedSocket {
  socket: Socket;
  /** The status line and the headers of the answer to the upgrade. */
  response: string;
  received(): Promise<string>;
  closed: Promise<void>;
}

async function openUpgrade(
  url: string,
  requestPath: string,
): Promise<UpgradedSocket> {
  const { hostname, port } = new URL(url);
  const socket = connect(Number(port), hostname);
  const closed = new Promise<void>((resolve) => socket.once("close", resolve));
  let text = "";
  let waiting: (() => void) | null = null;
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    text += chunk;
    waiting?.();
  });
  const next = async (until: (current: string) => boolean): Promise<void> => {
    while (!until(text)) {
      if (socket.destroyed) {
        throw new Error(`The socket closed after: ${JSON.stringify(text)}`);
      }
      await Promise.race([
        new Promise<void>((resolve) => {
          waiting = resolve;
        }),
        closed,
      ]);
    }
  };
  socket.write(
    `GET ${requestPath} HTTP/1.1\r\nhost: ${hostname}:${port}\r\nconnection: Upgrade\r\nupgrade: echo\r\n\r\n`,
  );
  await next((current) => current.includes("\r\n\r\n"));
  const end = text.indexOf("\r\n\r\n") + 4;
  const response = text.slice(0, end);
  text = text.slice(end);
  return {
    socket,
    response,
    async received() {
      await next((current) => current.length > 0);
      const value = text;
      text = "";
      return value;
    },
    closed,
  };
}

const ECHO_PROJECT = `let count = 0;
export async function createApplicationFactory() {
  return {
    async create() {
      count += 1;
      const instance = count;
      return {
        async fetch() {
          return new Response("instance-" + instance);
        },
        upgrade(request, socket, head) {
          socket.write(
            "HTTP/1.1 101 Switching Protocols\\r\\nconnection: Upgrade\\r\\nupgrade: echo\\r\\n\\r\\n",
          );
          socket.write("instance-" + instance + " " + request.url + head.toString());
          socket.on("data", (data) => socket.write(data));
        },
        async close() {},
      };
    },
  };
}
`;

test("passes an upgrade to the application, and a reset closes its socket", async (t) => {
  const { url } = await startFixtureServer(t, ECHO_PROJECT);

  const first = await openUpgrade(url, "/api/stream");
  assert.match(first.response, /^HTTP\/1\.1 101 /);
  assert.equal(await first.received(), "instance-1 /api/stream");
  first.socket.write("ping");
  assert.equal(await first.received(), "ping");

  const reset = await fetch(`${url}/__e2e/reset`, { method: "POST" });
  assert.equal(reset.status, 204);
  await first.closed;

  const second = await openUpgrade(url, "/other");
  assert.equal(await second.received(), "instance-2 /other");
  second.socket.destroy();
});

test("refuses an upgrade when the application takes none", async (t) => {
  const { url } = await startFixtureServer(
    t,
    `export async function createApplicationFactory() {
  return {
    async create() {
      return {
        async fetch() {
          return new Response("ok");
        },
        async close() {},
      };
    },
  };
}
`,
  );

  const refused = await openUpgrade(url, "/api/stream");
  assert.match(refused.response, /^HTTP\/1\.1 501 /);
  await refused.closed;
  assert.equal(await (await fetch(`${url}/health`)).text(), "ok");
});
