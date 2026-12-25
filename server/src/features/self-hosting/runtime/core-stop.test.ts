import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { connect, createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, onTestFinished } from "vitest";

const REPO_ROOT = path.resolve(__dirname, "../../../../..");
const LAUNCHER = path.join(REPO_ROOT, "server/launcher");

/** Lines of standard input release the work that waits for them. */
const ON_INPUT = `
const waiting = new Map();
process.stdin.on("data", (chunk) => {
  for (const name of String(chunk).trim().split("\\n")) waiting.get(name)?.();
});
const released = (name) => new Promise((resolve) => waiting.set(name, resolve));
const say = (text) => process.stdout.write(text + "\\n");
`;

/** A server entry whose requests wait until the test lets them finish. */
const SERVER_ENTRY = `
import { createServer } from "node:http";
${ON_INPUT}
export const loadSelfHostedServerConfig = (env) => ({ port: Number(env.PORT) });
export const hasRunningBackup = () => process.env.TEST_BACKUP === "true";
export const startSelfHostedServer = ({ port }) => {
  const answered = new Set();
  const server = createServer(async (request, response) => {
    const name = request.url.slice(1) || "request";
    say(name + " started");
    if (process.env.TEST_EARLY_HEADERS === "true") response.write("early");
    if (!answered.has(name)) await released(name);
    answered.add(name);
    response.end(name + " saved");
  });
  server.on("upgrade", (_request, socket) => {
    socket.on("error", () => {});
    socket.write("HTTP/1.1 101 Switching Protocols\\r\\nConnection: Upgrade\\r\\nUpgrade: websocket\\r\\n\\r\\n");
  });
  return server.listen(port, "127.0.0.1");
};
`;

const AUTH_ENTRY = `
${ON_INPUT}
export const createAuthRuntime = () => ({
  async handleRequest(request, response) {
    if (request.url === "/session") return response.end("session");
    say("auth started");
    await released("auth");
    say("auth finished");
  },
  async close() { say("auth pool closed"); },
});
`;

const STORAGE_ENTRY = `
${ON_INPUT}
export const createStorageGatewayHandler = () => {
  let write;
  const handler = (request, response) => {
    if (request.url === "/object") return response.end("object");
    say("write started");
    write = released("write").then(() => say("write finished"));
  };
  handler.drain = async () => write;
  return handler;
};
`;

/** Its request and its background task both need auth and storage. */
const FUNCTIONS_ENTRY = `
${ON_INPUT}
const read = async (port, path) =>
  (await fetch("http://127.0.0.1:" + port + path)).text();
export const createFunctionsRuntime = ({ env }) => {
  const tasks = new Set();
  return {
    resumeInterruptedSaves() {},
    backgroundTasks: tasks,
    async waitForBackgroundTasks() {
      while (tasks.size) await Promise.allSettled(tasks);
    },
    createTierHandler: () => async () => {
      say("function started");
      await released("function");
      say("function read " + (await read(env.MEMEX_CORE_AUTH_PORT, "/session")));
      const task = released("task").then(async () => {
        say("task read " + (await read(env.MEMEX_CORE_STORAGE_PORT, "/object")));
        tasks.delete(task);
      });
      tasks.add(task);
      say("task started");
    },
  };
};
`;

async function getFreePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
}

/** Sends no request: core would accept it before it handles the signal. */
function isPortOpen(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

const waitUntilClosed = (port: number) =>
  expect.poll(() => isPortOpen(port), { timeout: 10_000 }).toBe(false);

async function createFolder() {
  const folder = await mkdtemp(path.join(tmpdir(), "memex-core-stop-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

/** Starts core with the given module entries, each on its own port. */
async function startCore(
  entries: Partial<Record<"auth" | "storage" | "functions" | "server", string>>,
  env: Record<string, string> = {},
) {
  const folder = await createFolder();
  const ports = {
    auth: await getFreePort(),
    storage: await getFreePort(),
    functions: await getFreePort(),
    serverless: await getFreePort(),
    server: await getFreePort(),
  };
  for (const [name, source] of Object.entries(entries)) {
    await writeFile(path.join(folder, `${name}.mjs`), source);
  }
  await writeFile(
    path.join(folder, "manifest.json"),
    JSON.stringify({ tier: "test", functions: [] }),
  );
  const moduleEnv = Object.fromEntries(
    (["auth", "storage", "functions", "server"] as const).flatMap((name) => [
      [
        `MEMEX_CORE_ENABLE_${name.toUpperCase()}`,
        String(entries[name] !== undefined),
      ],
      [
        `MEMEX_CORE_${name.toUpperCase()}_ENTRY`,
        path.join(folder, `${name}.mjs`),
      ],
    ]),
  );
  const core = spawn(process.execPath, [path.join(LAUNCHER, "core.mjs")], {
    env: {
      PATH: process.env.PATH,
      HOST: "127.0.0.1",
      ...moduleEnv,
      MEMEX_CORE_AUTH_PORT: String(ports.auth),
      MEMEX_CORE_STORAGE_PORT: String(ports.storage),
      MEMEX_CORE_FUNCTIONS_ALWAYS_ON_PORT: String(ports.functions),
      MEMEX_CORE_FUNCTIONS_SERVERLESS_PORT: String(ports.serverless),
      MEMEX_CORE_SERVER_PORT: String(ports.server),
      ...env,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  onTestFinished(() => void core.kill("SIGKILL"));
  const exited = once(core, "exit");
  let output = "";
  for (const stream of [core.stdout, core.stderr]) {
    stream.on("data", (chunk) => (output += String(chunk)));
  }
  const waitForOutput = (text: string) =>
    expect.poll(() => output, { timeout: 10_000 }).toContain(text);
  await waitForOutput("[core] ready");
  return {
    core,
    ports,
    exited,
    waitForOutput,
    readOutput: () => output,
    release: (name: string) => core.stdin.write(`${name}\n`),
    /** Sends a request and leaves when `started` is in the output. */
    async leaveDuring(port: number, started: string) {
      const caller = request({ host: "127.0.0.1", port, path: "/work" });
      caller.on("error", () => undefined);
      caller.end();
      await waitForOutput(started);
      caller.destroy();
    },
  };
}

// systemd signals the whole service, and the launcher then signals its child.
it("finishes the open request when core gets the stop signal two times", async () => {
  const { core, ports, exited, release, waitForOutput } = await startCore({
    server: SERVER_ENTRY,
  });
  const answer = fetch(`http://127.0.0.1:${ports.server}/`).then((response) =>
    response.text(),
  );
  await waitForOutput("request started");

  core.kill("SIGTERM");
  await waitUntilClosed(ports.server);
  core.kill("SIGTERM");
  release("request");

  expect(await answer).toBe("request saved");
  expect(await exited).toEqual([0, null]);
});

it.each(["before", "after"])(
  "takes no request directly after an answer that starts %s the stop signal",
  async (start) => {
    const { core, ports, exited, release, readOutput, waitForOutput } =
      await startCore(
        { server: SERVER_ENTRY },
        { TEST_EARLY_HEADERS: String(start === "before") },
      );
    const next = "GET / HTTP/1.1\r\nHost: memex.example\r\n\r\n";
    const caller = connect(ports.server, "127.0.0.1");
    onTestFinished(() => void caller.destroy());
    let answers = "";
    caller.on("data", (chunk) => {
      answers += String(chunk);
      if (String(chunk).includes("saved")) caller.write(next);
    });
    caller.on("error", () => undefined);
    caller.write(next);
    await waitForOutput("request started");

    core.kill("SIGTERM");
    await waitUntilClosed(ports.server);
    release("request");

    expect(await exited).toEqual([0, null]);
    expect(answers.match(/saved/g)).toHaveLength(1);
    expect(readOutput().match(/request started/g)).toHaveLength(1);
  },
);

/** One connection whose requests do not wait for the answers before them. */
function openPipeline(port: number) {
  const socket = connect(port, "127.0.0.1");
  onTestFinished(() => void socket.destroy());
  let answers = "";
  socket.on("data", (chunk) => (answers += String(chunk)));
  socket.on("error", () => undefined);
  return {
    get: (name: string) =>
      socket.write(`GET /${name} HTTP/1.1\r\nHost: memex.example\r\n\r\n`),
    readAnswers: () => answers,
    closed: once(socket, "close").then(() => answers),
  };
}

it("finishes each accepted answer of one connection before it closes it", async () => {
  const { core, ports, exited, release, waitForOutput } = await startCore({
    server: SERVER_ENTRY,
  });
  const pipeline = openPipeline(ports.server);
  pipeline.get("first");
  pipeline.get("second");
  await waitForOutput("first started");
  await waitForOutput("second started");

  core.kill("SIGTERM");
  await waitUntilClosed(ports.server);
  release("first");
  await expect.poll(pipeline.readAnswers).toContain("first saved");
  release("second");

  const [firstAnswer, secondAnswer] = (await pipeline.closed).split(
    "first saved",
  );
  expect(firstAnswer).not.toMatch(/connection: close/i);
  expect(secondAnswer).toMatch(/connection: close[^]*second saved$/i);
  expect(await exited).toEqual([0, null]);
});

it("takes no request that comes behind an accepted one after the stop", async () => {
  const { core, ports, exited, release, readOutput, waitForOutput } =
    await startCore({ server: SERVER_ENTRY });
  const pipeline = openPipeline(ports.server);
  pipeline.get("first");
  await waitForOutput("first started");

  core.kill("SIGTERM");
  await waitUntilClosed(ports.server);
  pipeline.get("late");
  // The late request has reached core before the first answer ends.
  await new Promise((resolve) => setTimeout(resolve, 200));
  release("first");

  expect(await pipeline.closed).toMatch(/connection: close[^]*first saved$/i);
  expect(await exited).toEqual([0, null]);
  expect(readOutput()).not.toContain("late started");
});

it("does not wait for a connection that has sent no request", async () => {
  const { core, ports, exited } = await startCore({ server: SERVER_ENTRY });
  const caller = connect(ports.server, "127.0.0.1");
  caller.on("error", () => undefined);
  await once(caller, "connect");

  core.kill("SIGTERM");

  expect(await exited).toEqual([0, null]);
});

it("does not wait for an open WebSocket", async () => {
  const { core, ports, exited } = await startCore({ server: SERVER_ENTRY });
  const caller = request({
    host: "127.0.0.1",
    port: ports.server,
    headers: { connection: "Upgrade", upgrade: "websocket" },
  });
  caller.end();
  const [, socket] = await once(caller, "upgrade");
  socket.on("error", () => undefined);
  socket.resume();

  core.kill("SIGTERM");

  expect(await exited).toEqual([0, null]);
});

it("ends before its owner kills it and names what it cut", async () => {
  const { core, ports, exited, waitForOutput } = await startCore(
    { server: SERVER_ENTRY },
    { MEMEX_STOP_WINDOW_MS: "2500", TEST_BACKUP: "true" },
  );
  const answer = fetch(`http://127.0.0.1:${ports.server}/`).catch(() => "cut");
  await waitForOutput("request started");

  const signalledAt = Date.now();
  core.kill("SIGTERM");

  expect(await exited).toEqual([1, null]);
  expect(Date.now() - signalledAt).toBeLessThan(2_500);
  expect(await answer).toBe("cut");
  await waitForOutput(
    "[core] stop reached its limit of 1500 ms; cut before the end: server, backup",
  );
});

it("closes the auth pool after the request whose client left", async () => {
  const { core, ports, exited, release, leaveDuring, readOutput } =
    await startCore({ auth: AUTH_ENTRY });
  await leaveDuring(ports.auth, "auth started");

  core.kill("SIGTERM");
  await waitUntilClosed(ports.auth);
  release("auth");

  expect(await exited).toEqual([0, null]);
  expect(readOutput()).toContain("auth finished\nauth pool closed\n");
});

it("reports a module that failed to stop", async () => {
  const { core, ports, exited, waitForOutput } = await startCore({
    auth: `export const createAuthRuntime = () => ({
      handleRequest: async (_request, response) => { response.end("session"); },
      close: async () => { throw new TypeError("private detail"); },
    });`,
  });
  await (await fetch(`http://127.0.0.1:${ports.auth}/session`)).text();

  core.kill("SIGTERM");

  expect(await exited).toEqual([1, null]);
  await waitForOutput("[core] auth failed to stop: TypeError\n");
});

it("finishes the accepted storage write whose client left", async () => {
  const { core, ports, exited, release, leaveDuring, readOutput } =
    await startCore({ storage: STORAGE_ENTRY });
  await leaveDuring(ports.storage, "write started");

  core.kill("SIGTERM");
  await waitUntilClosed(ports.storage);
  release("write");

  expect(await exited).toEqual([0, null]);
  expect(readOutput()).toContain("write finished");
});

it("keeps auth and storage open for the functions that still work", async () => {
  const { core, ports, exited, release, leaveDuring, waitForOutput } =
    await startCore({
      auth: AUTH_ENTRY,
      storage: STORAGE_ENTRY,
      functions: FUNCTIONS_ENTRY,
    });
  await leaveDuring(ports.functions, "function started");

  core.kill("SIGTERM");
  await waitUntilClosed(ports.functions);
  release("function");
  await waitForOutput("function read session");
  await waitForOutput("task started");
  release("task");
  await waitForOutput("task read object");

  expect(await exited).toEqual([0, null]);
});

it("gives a service of the watchdog the window of the watchdog", async () => {
  const folder = await createFolder();
  const specPath = path.join(folder, "spec.json");
  const logPath = path.join(folder, "service.log");
  await writeFile(
    specPath,
    JSON.stringify({
      name: "service",
      command: process.execPath,
      args: [
        "-e",
        "console.log('window ' + process.env.MEMEX_STOP_WINDOW_MS); setInterval(() => {}, 1000); process.on('SIGTERM', () => process.exit())",
      ],
      env: { MEMEX_STOP_WINDOW_MS: "30000" },
      logPath,
      pidFile: path.join(folder, "service.pid"),
    }),
  );
  const watchdog = spawn(process.execPath, [
    path.join(LAUNCHER, "watchdog.mjs"),
    specPath,
  ]);
  const exited = once(watchdog, "exit");
  onTestFinished(async () => {
    watchdog.kill("SIGTERM");
    await exited;
  });
  const { STOP_WINDOW_MS } = await import(
    pathToFileURL(path.join(LAUNCHER, "stop-windows.mjs")).href
  );

  await expect
    .poll(() => readFile(logPath, "utf8").catch(() => ""), { timeout: 10_000 })
    .toBe(`window ${STOP_WINDOW_MS.watchdog}\n`);
});
