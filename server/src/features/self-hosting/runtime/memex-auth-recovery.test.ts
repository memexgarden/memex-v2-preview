/**
 * Memex Auth (`server/services/railway/auth`) with the real database: what
 * stays after a failed write, a lost connection, a slow provider and a stop.
 * Each test starts its own service on the database of the test stack.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { connect, createServer, type AddressInfo } from "node:net";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { Pool } from "pg";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { newTestUserCredentials, resolveTestStack } from "../../core/tests";
import {
  createMemexAuthEnv,
  failNextStatement,
  jsonRequest,
  MEMEX_AUTH_ENTRY,
  MEMEX_AUTH_ORIGIN,
  startMemexAuth,
} from "./test-memex-auth";

const TIME_ZONE = { memex_client_time_zone: "Europe/Berlin" };
const isTimeZoneWrite = (statement: string) =>
  statement.includes("memex_client_time_zone");

// The test setup fails a test that writes an unexpected line to the console.
const whileLogging = (
  messageIncludes: string,
  request: () => Promise<Response>,
  method: "error" | "warn" = "error",
) =>
  withExpectedConsoleCalls({
    expectations: [{ method, messageIncludes, maxCalls: 1 }],
    run: request,
  });
const FAILED_REQUEST = "Memex Auth request failed";

let db: Pool;
let databaseUrl: string;
const createdIds: string[] = [];

beforeAll(async () => {
  ({ databaseUrl } = await resolveTestStack());
  db = new Pool({ connectionString: databaseUrl, max: 4 });
});

afterAll(async () => {
  await db.query('delete from memex_auth."user" where id = any($1)', [
    createdIds,
  ]);
  await db.end();
});

async function getFreePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
}

// A crash and a stop signal must not end the test process.
async function spawnMemexAuth() {
  const port = await getFreePort();
  const { adminKey, env } = createMemexAuthEnv(databaseUrl);
  const service = spawn(process.execPath, [MEMEX_AUTH_ENTRY], {
    env: {
      PATH: process.env.PATH,
      HOST: "127.0.0.1",
      PORT: String(port),
      ...env,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  onTestFinished(() => void service.kill("SIGKILL"));
  const exited = once(service, "exit");
  await once(service.stdout, "data");
  return {
    adminKey,
    service,
    port,
    exited,
    url: `http://127.0.0.1:${port}/api/v1/auth`,
  };
}

function isPortOpen(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

async function createAccount(url: string, adminKey: string) {
  const id = randomUUID();
  createdIds.push(id);
  const credentials = newTestUserCredentials();
  const created = await fetch(
    `${url}/admin/users`,
    jsonRequest("POST", { id, ...credentials, email_confirm: true }, adminKey),
  );
  expect(created.status).toBe(200);
  return { id, ...credentials };
}

async function signUpGuest(url: string) {
  const response = await fetch(`${url}/signup`, jsonRequest("POST", {}));
  const session = (await response.json()) as {
    access_token: string;
    user: { id: string };
  };
  createdIds.push(session.user.id);
  return session;
}

// A held row stops the service inside its write at a known point.
async function holdRows(sql: string, id: string) {
  const client = await db.connect();
  await client.query("begin");
  await client.query(sql, [id]);
  const { rows } = await client.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  let isHeld = true;
  const release = async () => {
    if (!isHeld) return;
    isHeld = false;
    await client.query("rollback");
    client.release();
  };
  onTestFinished(release);
  const waitForService = () =>
    vi.waitFor(
      async () => {
        const waiting = await db.query<{ pid: number }>(
          "select pid from pg_stat_activity where $1 = any(pg_blocking_pids(pid))",
          [rows[0]!.pid],
        );
        expect(waiting.rows).toHaveLength(1);
        return waiting.rows[0]!.pid;
      },
      { timeout: 10_000 },
    );
  return { release, waitForService };
}

const holdAccount = (id: string) =>
  holdRows('select from memex_auth."user" where id = $1 for update', id);

describe("a write that fails", () => {
  it("leaves no account when the time zone of a sign-up cannot be stored", async () => {
    const { url, runtime } = await startMemexAuth(databaseUrl);
    const credentials = newTestUserCredentials();
    const signUp = () =>
      fetch(
        `${url}/signup`,
        jsonRequest("POST", { ...credentials, data: TIME_ZONE }),
      );
    const failure = failNextStatement(runtime.pool, isTimeZoneWrite);

    const first = await whileLogging("Failed to create user", signUp);
    const second = await signUp();

    expect(failure.hasFailed()).toBe(true);
    expect(first.ok).toBe(false);
    expect(second.status).toBe(200);
    const { rows } = await db.query<{ id: string; user_metadata: object }>(
      'select id, user_metadata from memex_auth."user" where email = $1',
      [credentials.email.toLowerCase()],
    );
    createdIds.push(...rows.map(({ id }) => id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.user_metadata).toEqual(TIME_ZONE);
  });

  it("lets a guest repeat the claim when the time zone cannot be stored", async () => {
    const { url, runtime } = await startMemexAuth(databaseUrl);
    const guest = await signUpGuest(url);
    const credentials = newTestUserCredentials();
    const claim = () =>
      fetch(
        `${url}/user`,
        jsonRequest(
          "PUT",
          { ...credentials, data: TIME_ZONE },
          guest.access_token,
        ),
      );
    failNextStatement(runtime.pool, isTimeZoneWrite);

    expect((await whileLogging(FAILED_REQUEST, claim)).status).toBe(500);
    expect((await claim()).status).toBe(200);

    const { rows } = await db.query(
      'select email, "isAnonymous", user_metadata from memex_auth."user" where id = $1',
      [guest.user.id],
    );
    expect(rows).toEqual([
      {
        email: credentials.email.toLowerCase(),
        isAnonymous: false,
        user_metadata: TIME_ZONE,
      },
    ]);
  });

  it("keeps the old password when the time zone of the change cannot be stored", async () => {
    const { url, adminKey, runtime } = await startMemexAuth(databaseUrl);
    const { email, password } = await createAccount(url, adminKey);
    const newPassword = newTestUserCredentials().password;
    const signIn = (secret: string) =>
      fetch(
        `${url}/token?grant_type=password`,
        jsonRequest("POST", { email, password: secret }),
      );
    const session = (await (await signIn(password)).json()) as {
      access_token: string;
    };
    const change = () =>
      fetch(
        `${url}/user`,
        jsonRequest(
          "PUT",
          {
            password: newPassword,
            current_password: password,
            data: TIME_ZONE,
          },
          session.access_token,
        ),
      );
    failNextStatement(runtime.pool, isTimeZoneWrite);

    expect((await whileLogging(FAILED_REQUEST, change)).status).toBe(500);
    expect((await signIn(password)).status).toBe(200);
    const repeated = await change();

    expect(repeated.status).toBe(200);
    expect(await repeated.json()).toMatchObject({ user_metadata: TIME_ZONE });
    expect((await signIn(newPassword)).status).toBe(200);
  });

  it("creates no admin account when its answer cannot be read", async () => {
    const { url, adminKey, runtime } = await startMemexAuth(databaseUrl);
    const id = randomUUID();
    createdIds.push(id);
    const create = () =>
      fetch(
        `${url}/admin/users`,
        jsonRequest("POST", { id, ...newTestUserCredentials() }, adminKey),
      );
    failNextStatement(runtime.pool, (statement) =>
      statement.includes("AS identities"),
    );

    expect((await whileLogging(FAILED_REQUEST, create)).status).toBe(500);
    expect((await create()).status).toBe(200);
  });

  it("reports why a change failed when the rollback fails too", async () => {
    const { url, adminKey, runtime } = await startMemexAuth(databaseUrl);
    const account = await createAccount(url, adminKey);
    const failure = failNextStatement(runtime.pool, (statement) =>
      statement.includes("rollback"),
    );
    const create = (email: string) =>
      fetch(`${url}/admin/users`, jsonRequest("POST", { email }, adminKey));

    const refused = await create(account.email);

    expect(failure.hasFailed()).toBe(true);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({
      code: "user_already_exists",
      message: "Account already registered",
    });
    // An idle connection with an open transaction would break a later request.
    expect(runtime.pool.idleCount).toBe(runtime.pool.totalCount);
    await createAccount(url, adminKey);
  });
});

// A refused or failed request would end the sign-in without the time limit.
function stopProviderAnswers() {
  const realFetch = globalThis.fetch;
  const asked: string[] = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const target = String(input instanceof Request ? input.url : input);
    if (target.startsWith("http://127.0.0.1:")) return realFetch(input, init);
    asked.push(target);
    return new Promise(() => {});
  });
  onTestFinished(() => void vi.unstubAllGlobals());
  return asked;
}

it("refuses a malformed session token", async () => {
  const { url } = await startMemexAuth(databaseUrl);
  const { access_token: token } = await signUpGuest(url);
  const [header, payload, signature] = token.split(".");
  const noJson = Buffer.from("no JSON").toString("base64url");
  const readUser = (accessToken: string) =>
    fetch(`${url}/user`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });

  expect((await readUser(token)).status).toBe(200);
  for (const malformed of [
    `${header}.${payload}.AAAA`,
    `${noJson}.${payload}.${signature}`,
    `${header}.${noJson}.${signature}`,
  ]) {
    expect((await readUser(malformed)).status).toBe(401);
  }
});

it("refuses a Google ID token when Google does not send its certificates", async () => {
  const { url } = await startMemexAuth(databaseUrl);
  const asked = stopProviderAnswers();
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = `${encode({ alg: "RS256", kid: "test-key" })}.${encode({ sub: "1" })}.c2ln`;

  const refused = await whileLogging(
    "Invalid id token",
    () =>
      fetch(`${url}/token?grant_type=id_token`, {
        ...jsonRequest("POST", { provider: "google", id_token: token }),
        signal: AbortSignal.timeout(20_000),
      }),
    "warn",
  );

  expect(asked).toEqual(["https://www.googleapis.com/oauth2/v3/certs"]);
  expect(refused.status).toBe(401);
  expect(await refused.json()).toEqual({
    code: "invalid_request",
    message: "Google sign-in could not be verified",
  });
});

it("ends a sign-in when the provider does not answer", async () => {
  const { url } = await startMemexAuth(databaseUrl);
  const asked = stopProviderAnswers();
  const start = await fetch(
    `${url}/authorize?provider=google&redirect_to=${MEMEX_AUTH_ORIGIN}/auth`,
    { redirect: "manual" },
  );
  const state = new URL(start.headers.get("location")!).searchParams.get(
    "state",
  );
  const cookie = start.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");

  const callback = await whileLogging(
    "Failed to validate authorization code",
    () =>
      fetch(`${url}/callback?code=code&state=${state}`, {
        redirect: "manual",
        headers: { cookie },
        signal: AbortSignal.timeout(20_000),
      }),
  );

  expect(asked).toEqual(["https://oauth2.googleapis.com/token"]);
  const target = new URL(callback.headers.get("location")!);
  expect(new URLSearchParams(target.hash.slice(1)).get("error")).toBe(
    "access_denied",
  );
});

it("keeps running when the database ends a connection inside a change", async () => {
  const { url, adminKey, service } = await spawnMemexAuth();
  const account = await createAccount(url, adminKey);
  const rows = await holdAccount(account.id);
  const change = fetch(
    `${url}/admin/users/${account.id}`,
    jsonRequest("PUT", { user_metadata: { changed: true } }, adminKey),
  );

  await db.query("select pg_terminate_backend($1)", [
    await rows.waitForService(),
  ]);
  const refused = await change;
  await rows.release();

  expect(refused.status).toBe(500);
  expect(await refused.json()).toEqual({
    message: "Authentication service error",
  });
  expect(service.exitCode).toBeNull();
  expect((await fetch(`${url}/health`)).status).toBe(200);
});

// systemd signals the whole service, and the launcher then signals its child.
it("finishes the open request when it gets the stop signal two times", async () => {
  const { url, adminKey, service, port, exited } = await spawnMemexAuth();
  const account = await createAccount(url, adminKey);
  const rows = await holdAccount(account.id);
  const change = fetch(
    `${url}/admin/users/${account.id}`,
    jsonRequest("PUT", { user_metadata: { changed: true } }, adminKey),
  );
  await rows.waitForService();

  service.kill("SIGTERM");
  await expect.poll(() => isPortOpen(port), { timeout: 10_000 }).toBe(false);
  service.kill("SIGTERM");
  await rows.release();

  const answer = await change;
  expect(answer.status).toBe(200);
  expect(answer.headers.get("connection")).toBe("close");
  expect(await answer.json()).toMatchObject({
    user_metadata: { changed: true },
  });
  expect(await exited).toEqual([0, null]);
});

it("finishes an accepted sign-out after its client left and before the pool closes", async () => {
  const { url, runtime } = await startMemexAuth(databaseUrl);
  const guest = await signUpGuest(url);
  await db.query(
    `insert into memex_auth.guest_session_handoff
       (source_session_id, user_id, proof_digest, inactivity_seconds)
     values ($1, $2, sha256('proof'), 0)`,
    [randomUUID(), guest.user.id],
  );
  const rows = await holdRows(
    "select from memex_auth.guest_session_handoff where user_id = $1 for update",
    guest.user.id,
  );
  const client = new AbortController();
  const signOut = fetch(`${url}/logout`, {
    method: "POST",
    headers: { authorization: `Bearer ${guest.access_token}` },
    signal: client.signal,
  }).catch(() => undefined);
  await rows.waitForService();

  client.abort();
  await signOut;
  const closed = runtime.close();
  await rows.release();
  await closed;

  const sessions = await db.query(
    'select id from memex_auth.session where "userId" = $1',
    [guest.user.id],
  );
  expect(sessions.rows).toEqual([]);
});
