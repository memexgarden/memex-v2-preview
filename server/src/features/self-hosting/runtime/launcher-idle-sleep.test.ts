/**
 * Backend entry (process, real clock): the launcher's idle sleep
 * (coverage-plan/backend-only.md, native launcher: idle-sleep-and-wake).
 *
 * Needs a namespace started with `MEMEX_IDLE_SLEEP_MINUTES=1` and
 * `MEMEX_REALTIME_IDLE_SLEEP_MINUTES=1` in its .env (above the e2e-ns
 * overrides block), for example the `fresh` namespace:
 *   MEMEX_TEST_NAMESPACE=fresh pnpm exec vitest run src/features/self-hosting/runtime/launcher-idle-sleep.test.ts
 * Slow: each sleep takes about a minute of idle time.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  createTestBackend,
  requestJson,
  type TestBackend,
} from "../../core/tests/api";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../..",
);
const SLEEPING_SERVICES = ["qdrant", "workers", "provider-runtime", "realtime"];

interface NamespaceInfo {
  cacheDir: string;
  ports: Record<string, number>;
}

async function namespaceInfo(backend: TestBackend): Promise<NamespaceInfo> {
  return JSON.parse(
    await readFile(path.join(backend.stack.homeDir, "namespace.json"), "utf8"),
  ) as NamespaceInfo;
}

async function readServices(
  backend: TestBackend,
  info: NamespaceInfo,
): Promise<{ name: string; state: string; pid: number | null }[]> {
  const { stdout } = await execFileAsync(
    process.execPath,
    [
      path.join(repoRoot, "server/launcher/cli.mjs"),
      "status",
      "--json",
      "--home",
      backend.stack.homeDir,
      "--cache-dir",
      info.cacheDir,
    ],
    { cwd: repoRoot, timeout: 30_000 },
  );
  return JSON.parse(stdout);
}

async function serviceStates(
  backend: TestBackend,
  info: NamespaceInfo,
): Promise<Record<string, string>> {
  const rows = await readServices(backend, info);
  return Object.fromEntries(rows.map((row) => [row.name, row.state]));
}

async function waitForStates(
  backend: TestBackend,
  info: NamespaceInfo,
  services: string[],
  state: string,
  timeoutMs: number,
) {
  return backend.waitFor(
    async () => {
      const states = await serviceStates(backend, info);
      return services.every((name) => states[name] === state) ? states : null;
    },
    {
      description: `${services.join(", ")} to be ${state}`,
      timeoutMs,
      intervalMs: 5_000,
    },
  );
}

async function assertIdleSleepArmed(backend: TestBackend) {
  const spec = JSON.parse(
    await readFile(
      path.join(backend.stack.homeDir, "state/pids/activator.spec.json"),
      "utf8",
    ),
  ) as { services?: { name: string; idleSleepMinutes?: number }[] };
  expect(
    Object.fromEntries(
      (spec.services ?? []).map((service) => [
        service.name,
        service.idleSleepMinutes,
      ]),
    ),
  ).toEqual({
    qdrant: 1,
    workers: 1,
    "provider-runtime": 1,
    realtime: 1,
    rest: 1,
    "object-storage": 1,
  });
}

async function waitForRow(
  backend: TestBackend,
  params: { sql: string; id: string; expected: Record<string, unknown> },
) {
  await expect
    .poll(
      async () => (await backend.db.query(params.sql, [params.id])).rows[0],
      { timeout: 120_000, interval: 2_000 },
    )
    .toMatchObject(params.expected);
}

describe("launcher idle sleep", () => {
  it("sleeping services answer their first request, then sleep again after a minute idle", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    await assertIdleSleepArmed(backend);
    const info = await namespaceInfo(backend);
    const user = await backend.createUser();

    await waitForStates(backend, info, SLEEPING_SERVICES, "sleeping", 240_000);

    const collections = await requestJson<{ status?: string }>(
      `${backend.stack.qdrantUrl}/collections`,
      {
        headers: backend.stack.qdrantApiKey
          ? { "api-key": backend.stack.qdrantApiKey }
          : {},
      },
    );
    expect(collections.status).toBe(200);
    expect(collections.body.status).toBe("ok");

    // The workers runtime answers 503 "starting" until its runners run
    // (background-workers/runtime.ts); callers retry. Ready in ~1.2 s here.
    const workersUrl = `http://127.0.0.1:${info.ports.workers}/ping`;
    const firstPing = await requestJson<{ ok?: boolean; error?: string }>(
      workersUrl,
    );
    expect([
      { status: 200, body: { ok: true } },
      { status: 503, body: { error: "Background workers are starting" } },
    ]).toContainEqual({
      status: firstPing.status,
      body:
        firstPing.status === 200
          ? { ok: firstPing.body.ok }
          : { error: firstPing.body.error },
    });
    await backend.waitFor(
      async () => (await requestJson(workersUrl)).status === 200,
      {
        description: "woken workers to answer /ping",
        timeoutMs: 10_000,
        intervalMs: 200,
      },
    );

    const providerRuntime = await requestJson(
      `http://127.0.0.1:${info.ports.providerRuntime}/health`,
    );
    expect(providerRuntime.status).toBe(200);

    // The join wakes Realtime. realtime-js gives a join 10 s; a wake can
    // take longer on a busy machine (30.8 s in a loaded run), so a join
    // that timed out is tried again, as the app's content-change feed does
    // (content-changes-realtime.ts). A refusal still fails at once.
    const subscription = await backend.waitFor(
      async () => {
        const attempt = await backend.subscribe(
          user,
          `user-content-changes:${user.id}`,
        );
        if (attempt.status === "TIMED_OUT") {
          await attempt.close();
          return null;
        }
        return attempt;
      },
      {
        description: "the woken Realtime to accept the join",
        timeoutMs: 120_000,
      },
    );
    expect(subscription.status).toBe("SUBSCRIBED");
    await subscription.close();

    const awake = await serviceStates(backend, info);
    expect(
      Object.fromEntries(SLEEPING_SERVICES.map((name) => [name, awake[name]])),
    ).toEqual({
      qdrant: "running",
      workers: "running",
      "provider-runtime": "running",
      realtime: "running",
    });

    await waitForStates(backend, info, SLEEPING_SERVICES, "sleeping", 240_000);
  }, 600_000);

  it("a direct call wakes the sleeping workers and gets its answer", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    await assertIdleSleepArmed(backend);
    const info = await namespaceInfo(backend);
    await waitForStates(backend, info, ["workers"], "sleeping", 240_000);

    const response = await fetch(
      `http://127.0.0.1:${info.ports.workers}/run/pdf-ingestion?wait=true`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${backend.stack.backgroundWorkerToken}`,
          "Content-Type": "application/json",
        },
        body: "{}",
      },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      runnerName: "pdf-ingestion",
    });
    await waitForStates(backend, info, ["workers"], "running", 30_000);
  }, 300_000);

  it("continues a save, a chat and a PDF that a crash of core interrupted", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    await assertIdleSleepArmed(backend);
    const info = await namespaceInfo(backend);
    const user = await backend.createUser();
    const [pageId, chatId, pdfId, requestId, ingestionId] = Array.from(
      { length: 5 },
      () => randomUUID(),
    );
    onTestFinished(async () => {
      await backend.db.query(
        "delete from public.content_entities where id = any($1::uuid[])",
        [[pageId, chatId, pdfId]],
      );
    });
    await waitForStates(backend, info, ["workers"], "sleeping", 240_000);

    // No call can stop core between two stages, so the rows show that state.
    await backend.db.query(
      `insert into public.content_entities (id, type, user_id, metadata)
       values ($1, 'web', $3, $4::jsonb), ($2, 'pdf', $3, '{}'::jsonb)`,
      [
        pageId,
        pdfId,
        user.id,
        JSON.stringify({
          title: "Interrupted page",
          url: `https://example.com/${pageId}`,
          markdown: "This page was saved just before the server stopped.",
        }),
      ],
    );
    await backend.db.query(
      `insert into public.content_entities (id, type, user_id, metadata)
       values ($1, 'chatThread', $2, $3::jsonb)`,
      [chatId, user.id, JSON.stringify({ title: "Interrupted chat" })],
    );
    await backend.db.query(
      `insert into public.content_processing_requests
         (id, user_id, content_entity_id, content_type, original_payload,
          current_stage, fetch_status, enrichment_status, indexing_status,
          auto_tagging_status)
       values ($1, $2, $3, 'web', '{}'::jsonb, 'indexing', 'completed',
               'skipped', 'pending', 'skipped')`,
      [requestId, user.id, pageId],
    );
    await backend.db.query(
      `insert into public.pdf_ingestion_jobs
         (id, content_entity_id, user_id, model, transcription_prompt,
          source_storage_path)
       values ($1, $2, $3, 'none', 'none', $4)`,
      [ingestionId, pdfId, user.id, `missing/${ingestionId}.pdf`],
    );
    const services = await readServices(backend, info);
    const corePid = services.find(({ name }) => name === "core")?.pid;
    if (!corePid) throw new Error("Core has no process");
    process.kill(corePid, "SIGKILL");

    await waitForRow(backend, {
      sql: "select overall_status, indexing_status, last_error_message from public.content_processing_requests where id = $1",
      id: requestId,
      expected: { overall_status: "completed", indexing_status: "completed" },
    });
    await waitForRow(backend, {
      sql: "select lifecycle_status from public.content_entities where id = $1",
      id: chatId,
      expected: { lifecycle_status: "indexing-done" },
    });
    // The file is missing, so the woken worker ends this PDF with an error.
    await waitForRow(backend, {
      sql: "select status, error_message from public.pdf_ingestion_jobs where id = $1",
      id: ingestionId,
      expected: { status: "failed" },
    });
  }, 600_000);
});
