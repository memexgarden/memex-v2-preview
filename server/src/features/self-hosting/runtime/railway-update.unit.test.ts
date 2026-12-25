import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { expect, it, onTestFinished, vi } from "vitest";

const adapter = new URL(
  "../../../../../client/touchpoints/self-hosting/ops/railway-adapter.mjs",
  import.meta.url,
).href;

type Fault = (response: ServerResponse) => void;
const answer =
  (status: number, body = "{}"): Fault =>
  (response) =>
    void response.writeHead(status).end(body);
const dropConnection: Fault = (response) => void response.destroy();

/** A local Railway project whose deployments are ready at the second look. */
async function createProject() {
  const services = ["migrate", "memex-core"].map((name) => ({
    id: name,
    name,
    deployments: 1,
    looks: 1,
  }));
  const writes: string[] = [];
  const faults: { operation: string; answers: (Fault | undefined)[] } = {
    operation: "",
    answers: [],
  };
  const byId = (id: string) => services.find((service) => service.id === id)!;
  const operations = new Map<
    string,
    (input: { serviceId: string }) => Record<string, unknown>
  >([
    [
      "MemexRailwayProjectToken",
      () => ({
        projectToken: { projectId: "project", environmentId: "environment" },
      }),
    ],
    [
      "MemexRailwayServices",
      () => ({
        project: { services: { edges: services.map((node) => ({ node })) } },
      }),
    ],
    ["MemexRailwayVariables", () => ({ variables: {} })],
    [
      "MemexRailwayVariableCollectionUpsert",
      () => {
        writes.push("variables");
        return { variableCollectionUpsert: true };
      },
    ],
    [
      "MemexRailwayServiceInstance",
      ({ serviceId }) => {
        const service = byId(serviceId);
        const done = serviceId === "migrate" ? "COMPLETED" : "SUCCESS";
        const status = service.looks++ > 0 ? done : "BUILDING";
        const id = `${serviceId}-${service.deployments}`;
        return { serviceInstance: { latestDeployment: { id, status } } };
      },
    ],
    [
      "MemexRailwayServiceDeploy",
      ({ serviceId }) => {
        writes.push(`deploy ${serviceId}`);
        const service = byId(serviceId);
        service.deployments += 1;
        service.looks = 0;
        return {
          serviceInstanceDeployV2: `${serviceId}-${service.deployments}`,
        };
      },
    ],
  ]);
  const api = createServer(async (request, response) => {
    const { query, variables } = JSON.parse(await text(request));
    const operation = /(?:query|mutation) (\w+)/.exec(query)![1]!;
    const data = operations.get(operation)!(variables);
    const fault =
      operation === faults.operation ? faults.answers.shift() : undefined;
    if (fault) return fault(response);
    response.end(JSON.stringify({ data }));
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  const { port } = api.address() as AddressInfo;
  vi.stubEnv("MEMEX_RAILWAY_API_URL", `http://127.0.0.1:${port}`);
  vi.stubEnv("MEMEX_RAILWAY_PROJECT_TOKEN", randomUUID());
  vi.stubEnv("MEMEX_MANAGED_DEPLOYMENT", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    api.close();
    api.closeAllConnections();
  });
  const { applyRailwayRelease } = await import(adapter);
  const startedAt = Date.now();
  return {
    writes,
    faults,
    minutes: () => (Date.now() - startedAt) / 60_000,
    update: (): Promise<unknown> =>
      applyRailwayRelease({
        release: { version: "9.9.9" },
        log() {},
        sleep: async (ms: number) => vi.setSystemTime(Date.now() + ms),
      }),
  };
}

const ALL_WRITES = ["variables", "deploy migrate", "deploy memex-core"];

it.each([
  { fault: "a 502 answer", respond: answer(502) },
  { fault: "a rate limit", respond: answer(429) },
  { fault: "a broken answer", respond: answer(200, '{"data":') },
  { fault: "a closed connection", respond: dropConnection },
])("finishes an update after $fault to status reads", async ({ respond }) => {
  const { faults, update, writes } = await createProject();
  faults.operation = "MemexRailwayServiceInstance";
  // Each second read fails: before, during and after a deployment start.
  faults.answers = Array.from({ length: 80 }, (_, index) =>
    index % 2 ? respond : undefined,
  );

  await update();

  expect(writes).toEqual(ALL_WRITES);
});

it("finishes an update after a failed read of the variables", async () => {
  const { faults, update, writes } = await createProject();
  faults.operation = "MemexRailwayVariables";
  faults.answers = [answer(502)];

  await update();

  expect(writes).toEqual(ALL_WRITES);
});

it("starts no deployment while it cannot read the status", async () => {
  const { faults, minutes, update, writes } = await createProject();
  faults.operation = "MemexRailwayServiceInstance";
  faults.answers = [undefined, ...Array(1_000).fill(answer(502))];

  await expect(update()).rejects.toThrow("Railway API returned 502");

  expect(writes).toEqual(["variables"]);
  expect(minutes()).toBeCloseTo(15, 0);
});

it.each([
  { operation: "MemexRailwayServiceDeploy", writes: ALL_WRITES.slice(0, 2) },
  {
    operation: "MemexRailwayVariableCollectionUpsert",
    writes: ALL_WRITES.slice(0, 1),
  },
])("sends $operation one time when its answer is lost", async (expected) => {
  const { faults, update, writes } = await createProject();
  faults.operation = expected.operation;
  faults.answers = [answer(502)];

  await expect(update()).rejects.toThrow("Railway API returned 502");

  expect(writes).toEqual(expected.writes);
});

it.each([
  { reason: "a refused token", respond: answer(401), message: "returned 401" },
  {
    reason: "a rejected query",
    respond: answer(200, '{"errors":[{"message":"No access"}]}'),
    message: "rejected the operation: No access",
  },
])("stops at once after $reason", async ({ respond, message }) => {
  const { faults, minutes, update } = await createProject();
  faults.operation = "MemexRailwayServiceInstance";
  faults.answers = [respond];

  await expect(update()).rejects.toThrow(message);

  expect(minutes()).toBe(0);
});
