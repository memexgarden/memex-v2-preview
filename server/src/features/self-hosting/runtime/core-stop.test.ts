import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import {
  agentToken,
  createFolder,
  LAUNCHER,
  prepareCore,
  startCore,
  waitUntilClosed,
} from "./test-core";
import { openCoreDatabase } from "./test-core-database";
import {
  buildCoreModules,
  REPO_ROOT,
  type CoreModules,
} from "./test-core-modules";
import {
  callerKey,
  type Received,
} from "../../storage-quota/handlers/test-storage-gateway";

// Each test starts a core with its real modules.
vi.setConfig({ testTimeout: 120_000 });

let modules: CoreModules;
let database: Awaited<ReturnType<typeof openCoreDatabase>>;

beforeAll(async () => {
  [modules, database] = await Promise.all([
    buildCoreModules([
      "agent-create-user",
      "enrich-kindle-clippings-books",
      "upload-user-avatar",
    ]),
    openCoreDatabase(),
  ]);
}, 180_000);

afterAll(async () => {
  await modules?.remove();
  await database?.close();
});

const pagePath = (name: string) =>
  `/api/v1/storage/object/content-bodies/${name}.html`;
const isPage =
  (name: string) =>
  ({ method, path: target }: Pick<Received, "method" | "path">) =>
    method === "GET" && target.includes(`/${name}.html`);

/** The server, the storage gateway and an object store that does not answer. */
const startReads = (env?: Record<string, string>) =>
  startCore({
    modules,
    enabled: ["storage", "server"],
    hold: ({ method }) => method === "GET",
    env,
  });

const answer = ({ response }: Received, text: string) =>
  response.writeHead(200, { "content-type": "text/html" }).end(text);

const readPage = (port: number, name: string) =>
  fetch(`http://127.0.0.1:${port}${pagePath(name)}`, {
    headers: { authorization: `Bearer ${callerKey}` },
  }).then((response) => response.text());

/** Requests on one connection. None waits for the answer before it. */
function openPipeline(port: number) {
  const socket = connect(port, "127.0.0.1");
  onTestFinished(() => void socket.destroy());
  let answers = "";
  socket.on("data", (chunk) => (answers += String(chunk)));
  socket.on("error", () => undefined);
  return {
    socket,
    get: (name: string) =>
      socket.write(
        [
          `GET ${pagePath(name)} HTTP/1.1`,
          "Host: memex.example",
          `Authorization: Bearer ${callerKey}`,
          "\r\n",
        ].join("\r\n"),
      ),
    readAnswers: () => answers,
    closed: once(socket, "close").then(() => answers),
  };
}

const post = (
  port: number,
  pathname: string,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  fetch(`http://127.0.0.1:${port}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

const createAccount = () => ({
  email: `${randomUUID()}@example.com`,
  password: randomUUID(),
});

async function signUp(authPort: number, account = createAccount()) {
  const response = await post(authPort, "/api/v1/auth/signup", account);
  const session = (await response.json()) as {
    access_token: string;
    user: { id: string };
  };
  return {
    userId: session.user.id,
    headers: { authorization: `Bearer ${session.access_token}` },
  };
}

// systemd signals the whole service, and the launcher then signals its child.
it("finishes the open request when core gets the stop signal two times", async () => {
  const { ports, store, exited, stop } = await startReads();
  const page = readPage(ports.server, "first");
  const read = await store.next(isPage("first"));

  stop();
  await waitUntilClosed(ports.server);
  stop();
  answer(read, "first saved");

  expect(await page).toBe("first saved");
  expect(await exited).toEqual([0, null]);
});

it.each(["before", "after"])(
  "takes no request directly after an answer that starts %s the stop signal",
  async (start) => {
    const { ports, store, exited, stop } = await startReads();
    const pipeline = openPipeline(ports.server);
    pipeline.socket.on("data", (chunk) => {
      if (String(chunk).includes("saved")) pipeline.get("next");
    });
    pipeline.get("first");
    const read = await store.next(isPage("first"));
    if (start === "before") {
      read.response.writeHead(200).write("early ");
      await expect
        .poll(pipeline.readAnswers, { timeout: 10_000 })
        .toContain("early");
    }

    stop();
    await waitUntilClosed(ports.server);
    read.response.end("first saved");

    expect(await exited).toEqual([0, null]);
    expect(pipeline.readAnswers().match(/HTTP\/1\.1 /g)).toHaveLength(1);
    expect(pipeline.readAnswers()).toContain("first saved");
    expect(store.received.some(isPage("next"))).toBe(false);
  },
);

it("finishes each accepted answer of one connection before it closes it", async () => {
  const { ports, store, exited, stop } = await startReads();
  const pipeline = openPipeline(ports.server);
  pipeline.get("first");
  pipeline.get("second");
  const first = await store.next(isPage("first"));
  const second = await store.next(isPage("second"));

  stop();
  await waitUntilClosed(ports.server);
  answer(first, "first saved");
  await expect
    .poll(pipeline.readAnswers, { timeout: 10_000 })
    .toContain("first saved");
  answer(second, "second saved");

  expect(await pipeline.closed).toMatch(/first saved[^]*second saved/);
  expect(await exited).toEqual([0, null]);
});

it("tells the client of a stored page that the connection closes", async () => {
  const { ports, store, exited, stop } = await startReads();
  const pipeline = openPipeline(ports.server);
  pipeline.get("first");
  const read = await store.next(isPage("first"));

  stop();
  await waitUntilClosed(ports.server);
  answer(read, "first saved");

  const [headers] = (await pipeline.closed).split("\r\n\r\n");
  expect(headers).toMatch(/^connection: close$/im);
  expect(headers).not.toMatch(/keep-alive/i);
  expect(await exited).toEqual([0, null]);
});

it("takes no request that comes behind an accepted one after the stop", async () => {
  const { ports, store, exited, stop } = await startReads();
  const pipeline = openPipeline(ports.server);
  pipeline.get("first");
  const first = await store.next(isPage("first"));

  stop();
  await waitUntilClosed(ports.server);
  pipeline.get("late");
  // The late request has reached core before the first answer ends.
  await new Promise((resolve) => setTimeout(resolve, 200));
  answer(first, "first saved");

  expect(await pipeline.closed).toContain("first saved");
  expect(await exited).toEqual([0, null]);
  expect(store.received.some(isPage("late"))).toBe(false);
});

it("does not wait for a connection that has sent no request", async () => {
  const { ports, exited, stop } = await startReads();
  const { socket } = openPipeline(ports.server);
  await once(socket, "connect");

  stop();

  expect(await exited).toEqual([0, null]);
});

it("does not wait for an open WebSocket", async () => {
  const realtimeSockets: Socket[] = [];
  const realtime = http.createServer().listen(0, "127.0.0.1");
  realtime.on("upgrade", (_request, socket: Socket) => {
    realtimeSockets.push(socket);
    socket.on("error", () => undefined);
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
    );
  });
  await once(realtime, "listening");
  onTestFinished(() => {
    realtime.close();
    for (const socket of realtimeSockets) socket.destroy();
  });
  const { port } = realtime.address() as AddressInfo;
  const { ports, exited, stop } = await startReads({
    REALTIME_ORIGIN: `http://127.0.0.1:${port}`,
  });
  const caller = http.request({
    host: "127.0.0.1",
    port: ports.server,
    path: "/api/v1/realtime/websocket",
    headers: { connection: "Upgrade", upgrade: "websocket" },
  });
  caller.end();
  const [, socket] = await once(caller, "upgrade");
  socket.on("error", () => undefined);
  socket.resume();

  stop();

  expect(await exited).toEqual([0, null]);
});

it("ends before its owner kills it and names what it cut", async () => {
  const { ports, store, exited, stop, readOutput } = await startReads({
    MEMEX_STOP_WINDOW_MS: "2500",
  });
  const page = readPage(ports.server, "first").catch(() => "cut");
  await store.next(isPage("first"));

  const signalledAt = Date.now();
  stop();

  expect(await exited).toEqual([1, null]);
  expect(Date.now() - signalledAt).toBeLessThan(2_500);
  expect(await page).toBe("cut");
  expect(readOutput()).toContain(
    "[core] stop reached its limit of 1500 ms; cut before the end: server, storage-gateway",
  );
});

it("finishes a backup that runs", async () => {
  const folder = await createFolder();
  const backups = path.join(folder, "backups");
  const programs = path.join(folder, "programs");
  const envFile = path.join(folder, "instance.env");
  await Promise.all([mkdir(backups), mkdir(programs)]);
  await writeFile(
    envFile,
    [
      "MEMEX_MANAGED_DEPLOYMENT=true",
      `MEMEX_DATABASE_URL=${database.urlFor("postgres")}`,
      `MEMEX_BACKUP_PASSPHRASE=${randomUUID()}`,
      "",
    ].join("\n"),
  );
  // PostgreSQL's own program, as slow as the test needs it.
  const program = path.join(programs, "pg_dump");
  await writeFile(
    program,
    `#!/bin/sh
echo started > "${folder}/started"
while [ -d "${folder}" ] && [ ! -e "${folder}/release" ]; do sleep 0.1; done
for file; do :; done
echo dump > "$file"
`,
  );
  await chmod(program, 0o755);
  const account = createAccount();
  const { ports, stateRoot, exited, stop } = await startCore({
    modules,
    enabled: ["auth", "storage", "server"],
    database,
    env: {
      PATH: `${programs}:${process.env.PATH}`,
      MEMEX_RUNTIME_MODE: "self-hosted",
      MEMEX_REPO_ROOT: REPO_ROOT,
      MEMEX_LAUNCHER_HOME: path.join(folder, "home"),
      MEMEX_ENV_FILE: envFile,
      MEMEX_DATABASE_URL: database.urlFor("postgres"),
      MEMEX_ADMIN_EMAILS: account.email,
    },
  });
  const { userId, headers } = await signUp(ports.auth, account);
  await database.query(
    'update memex_auth."user" set "emailVerified" = true where id = $1',
    [userId],
  );
  const saved = await fetch(
    `http://127.0.0.1:${ports.server}/api/admin/backups`,
    {
      method: "PUT",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ mode: "folder", folder: backups }),
    },
  );
  expect(saved.status).toBe(200);
  const read = (file: string) => readFile(file, "utf8").catch(() => "");
  await expect
    .poll(() => read(path.join(folder, "started")), { timeout: 10_000 })
    .toBe("started\n");

  stop();
  await waitUntilClosed(ports.server);
  await writeFile(path.join(folder, "release"), "");

  expect(await exited).toEqual([0, null]);
  expect(await read(path.join(stateRoot, "last-backup.json"))).toContain(
    `"location": "folder:${backups}"`,
  );
});

it("closes the auth pool after the request whose client left", async () => {
  const { ports, exited, stop } = await startCore({
    modules,
    enabled: ["auth"],
    database,
  });
  const account = createAccount();
  const insert = database.hold((text) =>
    text.includes('insert into "session"'),
  );
  const client = new AbortController();
  const left = fetch(`http://127.0.0.1:${ports.auth}/api/v1/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(account),
    signal: client.signal,
  }).catch(() => "left");
  await insert.reached;
  client.abort();
  expect(await left).toBe("left");

  stop();
  await waitUntilClosed(ports.auth);
  insert.release();

  expect(await exited).toEqual([0, null]);
  // The sign-up writes this name last, after its transaction.
  expect(
    await database.query(
      `select s."memexProvider" as provider from memex_auth.session s
       join memex_auth."user" u on u.id = s."userId" where u.email = $1`,
      [account.email],
    ),
  ).toEqual([{ provider: "email" }]);
});

const startFunctions = () =>
  startCore({
    modules,
    enabled: ["auth", "storage", "functions"],
    database,
  });

it("keeps auth open for a function that still works", async () => {
  const { ports, exited, stop } = await startFunctions();
  // The first request loads Memex Auth, which can take longer than the
  // function waits for it.
  await fetch(`http://127.0.0.1:${ports.auth}/api/v1/auth/settings`);
  const { email } = createAccount();
  const lookup = database.hold(
    (text) =>
      text.includes("/user_profiles") &&
      text.includes(encodeURIComponent(email)),
  );
  const created = post(
    ports.functions,
    "/api/v1/functions/agent-create-user",
    { targetUserEmail: email },
    { "x-agent-service-token": agentToken },
  );
  await lookup.reached;

  stop();
  await waitUntilClosed(ports.functions);
  lookup.release();

  expect((await created).status).toBe(200);
  expect(await exited).toEqual([0, null]);
  expect(
    await database.query(
      'select email from memex_auth."user" where email = $1',
      [email],
    ),
  ).toEqual([{ email }]);
});

it("keeps storage open for a function that still works", async () => {
  const { ports, objects, exited, stop } = await startFunctions();
  const { userId, headers } = await signUp(ports.auth);
  const sessionCheck = database.hold((text) =>
    text.includes('FROM memex_auth."session"'),
  );
  const image = await readFile(
    path.join(REPO_ROOT, "client/src/files/icons/logo-16.png"),
  );
  const uploaded = post(
    ports.functions,
    "/api/v1/functions/upload-user-avatar",
    { bytesBase64: image.toString("base64"), mimeType: "image/png" },
    headers,
  );
  await sessionCheck.reached;

  stop();
  await waitUntilClosed(ports.functions);
  sessionCheck.release();

  expect((await uploaded).status).toBe(200);
  expect(await exited).toEqual([0, null]);
  const [avatar] = [...objects].filter(([key]) => key.includes(userId));
  expect(avatar?.[1]).toEqual({ body: image, type: "image/png" });
});

it("finishes the work that a function does after its answer", async () => {
  const { ports, exited, stop } = await startFunctions();
  const { headers } = await signUp(ports.auth);
  const isbn = "9780306406157";
  const save = database.hold(
    (text) => text.startsWith("POST") && text.includes(isbn),
  );
  const enriched = await post(
    ports.functions,
    "/api/v1/functions/enrich-kindle-clippings-books",
    { books: [{ clientBookKey: "book", title: "Book", isbn_13: [isbn] }] },
    headers,
  );
  expect(enriched.status).toBe(200);
  await enriched.json();
  await save.reached;

  stop();
  await waitUntilClosed(ports.functions);
  save.release();

  expect(await exited).toEqual([0, null]);
  expect(
    await database.query(
      "select metadata->>'title' as title from content_entities where external_id = $1",
      [`isbn:${isbn}`],
    ),
  ).toEqual([{ title: "Book" }]);
});

it("ends core inside the window of the watchdog that started it", async () => {
  const { env, ports, stateRoot, store } = await prepareCore({
    modules,
    enabled: ["storage", "server"],
    hold: ({ method }) => method === "GET",
    env: { MEMEX_STOP_WINDOW_MS: "30000" },
  });
  const specPath = path.join(stateRoot, "spec.json");
  const logPath = path.join(stateRoot, "core.log");
  await writeFile(
    specPath,
    JSON.stringify({
      name: "core",
      command: process.execPath,
      args: [path.join(LAUNCHER, "core.mjs")],
      env,
      logPath,
      pidFile: path.join(stateRoot, "core.pid"),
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
  const readLog = () => readFile(logPath, "utf8").catch(() => "");
  await expect.poll(readLog, { timeout: 60_000 }).toContain("[core] ready");
  const page = readPage(ports.server, "first").catch(() => "cut");
  await store.next(isPage("first"));

  watchdog.kill("SIGTERM");

  expect(await exited).toEqual([0, null]);
  expect(await page).toBe("cut");
  expect(await readLog()).toContain("[core] stop reached its limit of 9000 ms");
});
