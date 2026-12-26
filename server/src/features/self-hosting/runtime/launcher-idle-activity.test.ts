/**
 * Unit tests for local detached stack idle-shutdown config resolution,
 * gateway access-log chatter filtering, and core HTTP request tracking.
 */
import { once } from "node:events";
import {
  appendFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { injectLocalWorkersAccessLogTag } from "../../../../launcher/caddy.mjs";
import {
  DEFAULT_LOCAL_IDLE_SHUTDOWN_MINUTES,
  createLocalActivityTracker,
  isCoreProbeRequest,
  isGatewayActivityLogLine,
  readStackActivityMsEffect,
  recordStackActivityEffect,
  resolveLocalIdleShutdownMinutes,
  resolveLocalIdleShutdownMs,
  scanGatewayLogForActivityEffect,
} from "../../../../launcher/idle-activity.mjs";

const REPO_ROOT = path.resolve(__dirname, "../../../../..");

const readStackActivityMs = (activityFile: string) =>
  Effect.runPromise(readStackActivityMsEffect(activityFile));
const scanGatewayLogForActivity = (logPath: string, offset: number) =>
  Effect.runPromise(scanGatewayLogForActivityEffect(logPath, offset));

async function waitForCondition(
  predicate: () => Promise<boolean> | boolean,
  timeoutMs: number,
  intervalMs = 50,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await delay(intervalMs);
  }
  return false;
}

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
});

describe("local idle auto-shutdown config and activity filtering", () => {
  it("defaults to 20 minutes in local mode, supports 0 to disable, and disables non-local modes", () => {
    expect(DEFAULT_LOCAL_IDLE_SHUTDOWN_MINUTES).toBe(20);
    expect(resolveLocalIdleShutdownMinutes({ mode: "local", env: {} })).toBe(
      20,
    );
    expect(resolveLocalIdleShutdownMs({ mode: "local", env: {} })).toBe(
      20 * 60_000,
    );
    expect(
      resolveLocalIdleShutdownMinutes({
        mode: "local",
        env: { MEMEX_LOCAL_IDLE_SHUTDOWN_MINUTES: "5" },
      }),
    ).toBe(5);
    expect(
      resolveLocalIdleShutdownMs({
        mode: "local",
        env: { MEMEX_LOCAL_IDLE_SHUTDOWN_MINUTES: "0" },
      }),
    ).toBe(0);
    expect(
      resolveLocalIdleShutdownMinutes({ mode: "self-hosted", env: {} }),
    ).toBe(0);
    expect(resolveLocalIdleShutdownMinutes({ mode: "railway", env: {} })).toBe(
      0,
    );
    expect(() =>
      resolveLocalIdleShutdownMinutes({
        mode: "local",
        env: { MEMEX_LOCAL_IDLE_SHUTDOWN_MINUTES: "-5" },
      }),
    ).toThrow(/MEMEX_LOCAL_IDLE_SHUTDOWN_MINUTES/);
  });

  it("ignores health probes and internal worker polling while counting real traffic", async () => {
    expect(isCoreProbeRequest({ method: "GET", url: "/healthz" })).toBe(true);
    expect(isCoreProbeRequest({ method: "HEAD", url: "/ping" })).toBe(true);
    expect(
      isCoreProbeRequest({ method: "GET", url: "/api/v1/auth/healthz?x=1" }),
    ).toBe(true);
    expect(
      isCoreProbeRequest({ method: "POST", url: "/api/v1/functions/search" }),
    ).toBe(false);

    const rawCaddyfile = await readFile(
      path.join(REPO_ROOT, "server/services/railway/rest-gateway/Caddyfile"),
      "utf8",
    );
    const taggedCaddyfile = injectLocalWorkersAccessLogTag(rawCaddyfile);
    expect(taggedCaddyfile).toContain(
      "log_append @workers_key memex_internal_caller workers",
    );
    const siteBlockIdx = taggedCaddyfile.indexOf(
      ":{$MEMEX_GATEWAY_LISTEN_PORT",
    );
    const tagIdx = taggedCaddyfile.indexOf("@workers_key");
    expect(siteBlockIdx).toBeGreaterThan(-1);
    expect(tagIdx).toBeGreaterThan(siteBlockIdx);

    expect(
      isGatewayActivityLogLine(
        JSON.stringify({
          logger: "tls.cache.maintenance",
          msg: "started background certificate maintenance",
        }),
      ),
    ).toBe(false);
    expect(
      isGatewayActivityLogLine(
        JSON.stringify({
          logger: "http.log.access.log0",
          msg: "handled request",
          request: { method: "GET", uri: "/" },
          status: 403,
        }),
      ),
    ).toBe(false);
    expect(
      isGatewayActivityLogLine(
        JSON.stringify({
          logger: "http.log.access.log0",
          msg: "handled request",
          memex_internal_caller: "workers",
          request: {
            method: "POST",
            uri: "/api/v1/rest/rpc/claim_pdf_ingestion_jobs",
          },
          status: 200,
        }),
      ),
    ).toBe(false);
    expect(
      isGatewayActivityLogLine(
        JSON.stringify({
          logger: "http.log.access.log0",
          msg: "handled request",
          request: {
            method: "GET",
            uri: "/api/v1/rest/user_content_entities?limit=10",
          },
          status: 200,
        }),
      ),
    ).toBe(true);

    const dir = await makeTempDir("memex-gw-scan-");
    const logPath = path.join(dir, "gateway.log");
    await writeFile(
      logPath,
      `${JSON.stringify({
        logger: "http.log.access.log0",
        msg: "handled request",
        request: { method: "GET", uri: "/api/v1/rest/items" },
        status: 200,
      })}\n`,
    );
    const initialOffset = (await readFile(logPath)).length;

    await appendFile(
      logPath,
      [
        JSON.stringify({
          logger: "http.log.access.log0",
          msg: "handled request",
          request: { method: "GET", uri: "/" },
          status: 403,
        }),
        JSON.stringify({
          logger: "http.log.access.log0",
          msg: "handled request",
          memex_internal_caller: "workers",
          request: {
            method: "POST",
            uri: "/api/v1/rest/rpc/claim_content_embedding_jobs",
          },
          status: 200,
        }),
      ].join("\n") + "\n",
    );
    const afterChatter = await scanGatewayLogForActivity(
      logPath,
      initialOffset,
    );
    expect(afterChatter.sawActivity).toBe(false);
    expect(afterChatter.nextOffset).toBeGreaterThan(initialOffset);

    await appendFile(
      logPath,
      `${JSON.stringify({
        logger: "http.log.access.log0",
        msg: "handled request",
        request: { method: "POST", uri: "/api/v1/functions/execute-action" },
        status: 200,
      })}\n`,
    );
    const afterReal = await scanGatewayLogForActivity(
      logPath,
      afterChatter.nextOffset,
    );
    expect(afterReal.sawActivity).toBe(true);
  });

  it("tracks real HTTP requests in core without letting health probes reset activity", async () => {
    const dir = await makeTempDir("memex-core-tracker-");
    const activityFile = path.join(dir, "idle-activity.json");
    let bgActive = false;

    const server = createServer((req, res) => {
      if (req.url === "/slow") {
        setTimeout(() => {
          res.writeHead(200).end("done");
        }, 120);
        return;
      }
      res.writeHead(200).end("ok");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const port = (server.address() as AddressInfo).port;

    const tracker = createLocalActivityTracker({
      run: Effect.runFork,
      activityFile,
      servers: [server],
      hasBackgroundTasks: () => bgActive,
      throttleMs: 25,
      heartbeatIntervalMs: 40,
    });

    try {
      await fetch(`http://127.0.0.1:${port}/healthz`);
      await fetch(`http://127.0.0.1:${port}/ping`);
      await fetch(`http://127.0.0.1:${port}/api/v1/auth/healthz`);
      await delay(50);
      expect(await readStackActivityMs(activityFile)).toBe(0);

      await fetch(`http://127.0.0.1:${port}/api/v1/items`);
      const firstActivity = await waitForCondition(
        async () => (await readStackActivityMs(activityFile)) > 0,
        2_000,
      );
      expect(firstActivity).toBe(true);
      const t1 = await readStackActivityMs(activityFile);

      bgActive = true;
      await fetch(`http://127.0.0.1:${port}/slow`);
      await delay(90);
      const t2 = await readStackActivityMs(activityFile);
      expect(t2).toBeGreaterThan(t1);
      bgActive = false;
    } finally {
      tracker?.stop();
      server.close();
      await once(server, "close");
    }
  });

  it("leaves no temporary file when the activity cannot be stored", async () => {
    const dir = await makeTempDir("memex-idle-activity-");
    // A folder with the name of the file refuses the last step of the write.
    const activityFile = path.join(dir, "idle-activity.json");
    await mkdir(activityFile);

    await expect(
      Effect.runPromise(recordStackActivityEffect(activityFile)),
    ).rejects.toMatchObject({ syscall: "rename" });
    expect(await readdir(dir)).toEqual(["idle-activity.json"]);
  });
});
