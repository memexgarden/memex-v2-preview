import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import { expect, it, onTestFinished, vi } from "vitest";
import { pointBackendCodeAtNamespace } from "../../../auto-tagging/testing/test-ai-prompt-rules";
import { createTestBackend } from "../../../core/tests/api";
import { createGate } from "../test-background-workers-runtime";
import { createQdrantSearchSyncRunner } from "./qdrant-search-sync";

const MINUTE = 60_000;

/**
 * The runner on the real database and Logic, with snapshots kept once a minute.
 * Qdrant is an outside service, so its answers come from the test. A real
 * snapshot would also hold the collections that other tests use.
 */
async function setUp({ beforeAnswer }: { beforeAnswer?: () => Promise<void> }) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const logLines = installExpectedConsoleCallTracker([
    { method: "info", messageIncludes: "[qdrant-search-snapshots]" },
  ]);
  onTestFinished(() => logLines.restore());

  const snapshot = (name: string, ageMs: number) => ({
    name,
    size: 1,
    creation_time: new Date(Date.now() - ageMs).toISOString(),
  });
  let snapshots = [snapshot("fresh", 0), snapshot("old", 60 * MINUTE)];
  let createdCount = 0;
  const answerSnapshots = (method: string, path: string) => {
    if (method === "GET") return snapshots;
    if (method === "DELETE") {
      const name = path.split("/").at(-1);
      snapshots = snapshots.filter((kept) => kept.name !== name);
      return true;
    }
    createdCount += 1;
    const created = snapshot(`created-${createdCount}`, 0);
    snapshots = [...snapshots, created];
    return created;
  };
  const collections = new Map<string, unknown>();
  const answerRequest = (method: string, path: string, body: unknown) => {
    if (path.includes("/snapshots")) return answerSnapshots(method, path);
    if (path.endsWith("/exists")) return { exists: false };
    if (method === "GET") return collections.get(path);
    if (path.endsWith("/index")) return { status: "completed" };
    const created = body as Record<string, unknown>;
    collections.set(path, {
      status: "green",
      config: { ...created, params: created },
      payload_schema: {},
    });
    return true;
  };
  const fetchQdrant: typeof fetch = async (input, init) => {
    await beforeAnswer?.();
    const { pathname } = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const result = answerRequest(init?.method ?? "GET", pathname, body);
    return Response.json({ status: "ok", result });
  };

  const outcomes: unknown[] = [];
  const runner = createQdrantSearchSyncRunner({
    env: {
      QDRANT_SNAPSHOTS_ENABLED: "true",
      QDRANT_SNAPSHOT_INTERVAL_MS: String(MINUTE),
      QDRANT_SNAPSHOT_RETENTION: "1",
    },
    fetch: fetchQdrant,
    activity: {
      beginWorkCheck: (name) => (outcome) => {
        if (name.endsWith(":snapshots")) outcomes.push(outcome);
      },
      noteWorkActivity: () => {},
      setPendingWork: () => {},
    },
  });
  onTestFinished(() => runner.stop());
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout"],
    now: Date.now(),
    shouldAdvanceTime: true,
  });
  onTestFinished(() => void vi.useRealTimers());
  return {
    runner,
    outcomes,
    snapshotNames: () => snapshots.map(({ name }) => name),
    /** Gives work that a timer started the time to happen. */
    letWorkHappen: () => backend.db.query("select pg_sleep(0.5)"),
  };
}

it("keeps the newest snapshot until the stop, and counts a removal as work", async () => {
  const { runner, outcomes, snapshotNames, letWorkHappen } = await setUp({});
  await runner.start();
  await vi.waitFor(() => expect(outcomes).toHaveLength(1));
  expect(snapshotNames()).toEqual(["fresh"]);
  expect(outcomes).toEqual([{ didWork: true, hasPendingWork: false }]);

  await vi.advanceTimersByTimeAsync(MINUTE);
  await vi.waitFor(() => expect(snapshotNames()).toEqual(["created-1"]));

  await runner.stop();
  await vi.advanceTimersByTimeAsync(10 * MINUTE);
  await letWorkHappen();
  expect(snapshotNames()).toEqual(["created-1"]);
});

it("takes no snapshot when the stop comes during the start", async () => {
  const connecting = createGate();
  const answer = createGate();
  const { runner, snapshotNames, letWorkHappen } = await setUp({
    beforeAnswer: () => {
      connecting.open();
      return answer.opened;
    },
  });
  const start = runner.start();
  await connecting.opened;
  await runner.stop();
  answer.open();
  await start;
  await vi.advanceTimersByTimeAsync(10 * MINUTE);
  await letWorkHappen();
  expect(snapshotNames()).toEqual(["fresh", "old"]);
});
