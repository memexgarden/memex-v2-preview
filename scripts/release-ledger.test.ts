import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCreateDeploymentRequest,
  buildCreateDeploymentStatusRequest,
  buildListDeploymentsRequest,
  buildListDeploymentStatusesRequest,
  readLedger,
  recordDeployment,
} from "./deploy/release/ledger.mjs";

test("builds GitHub Deployments REST API requests with expected paths, headers and payloads", () => {
  const listReq = buildListDeploymentsRequest({
    owner: "memexgarden",
    repo: "memex-v2-preview",
    targetId: "mobile-native-ios",
    token: "tok-1",
  });
  assert.equal(
    listReq.url,
    "https://api.github.com/repos/memexgarden/memex-v2-preview/deployments?environment=release%2Fmobile-native-ios&per_page=20&page=1",
  );
  assert.equal(listReq.init.method, "GET");
  assert.equal(listReq.init.headers.Authorization, "Bearer tok-1");
  assert.equal(listReq.init.headers["X-GitHub-Api-Version"], "2022-11-28");

  const statusListReq = buildListDeploymentStatusesRequest({
    owner: "memexgarden",
    repo: "memex-v2-preview",
    deploymentId: 42,
    token: "tok-1",
  });
  assert.equal(
    statusListReq.url,
    "https://api.github.com/repos/memexgarden/memex-v2-preview/deployments/42/statuses?per_page=10",
  );

  const createReq = buildCreateDeploymentRequest({
    owner: "memexgarden",
    repo: "memex-v2-preview",
    targetId: "sdk",
    hash: "abc123",
    sha: "deadbeef1234",
    token: "tok-2",
  });
  assert.equal(
    createReq.url,
    "https://api.github.com/repos/memexgarden/memex-v2-preview/deployments",
  );
  assert.equal(createReq.init.method, "POST");
  assert.deepEqual(JSON.parse(createReq.init.body), {
    ref: "deadbeef1234",
    environment: "release/sdk",
    auto_merge: false,
    required_contexts: [],
    transient_environment: false,
    production_environment: true,
    payload: { hash: "abc123", sha: "deadbeef1234" },
    description: "Release sdk at deadbeef1234",
  });

  const createStatusReq = buildCreateDeploymentStatusRequest({
    owner: "memexgarden",
    repo: "memex-v2-preview",
    deploymentId: 99,
    targetId: "sdk",
    hash: "abc123def456",
    token: "tok-2",
    logUrl: "https://github.com/memexgarden/memex-v2-preview/actions/runs/7",
  });
  assert.equal(
    createStatusReq.url,
    "https://api.github.com/repos/memexgarden/memex-v2-preview/deployments/99/statuses",
  );
  assert.deepEqual(JSON.parse(createStatusReq.init.body), {
    state: "success",
    environment: "release/sdk",
    auto_inactive: true,
    description: "Released sdk (abc123def456)",
    log_url: "https://github.com/memexgarden/memex-v2-preview/actions/runs/7",
  });
});

test("readLedger returns latest success deployment, skips failures, and follows pagination", async () => {
  const responses = new Map<
    string,
    { status?: number; body: unknown; link?: string }
  >([
    [
      "https://api.github.com/repos/memexgarden/memex-v2-preview/deployments?environment=release%2Fsdk&per_page=20&page=1",
      {
        body: [
          {
            id: 20,
            sha: "sha-failed",
            payload: { hash: "h-fail", sha: "sha-failed" },
          },
        ],
        link: '<https://api.github.com/repos/memexgarden/memex-v2-preview/deployments?environment=release%2Fsdk&per_page=20&page=2>; rel="next"',
      },
    ],
    [
      "https://api.github.com/repos/memexgarden/memex-v2-preview/deployments/20/statuses?per_page=10",
      { body: [{ state: "failure" }] },
    ],
    [
      "https://api.github.com/repos/memexgarden/memex-v2-preview/deployments?environment=release%2Fsdk&per_page=20&page=2",
      {
        body: [
          {
            id: 10,
            sha: "sha-ok",
            payload: JSON.stringify({ hash: "h-ok", sha: "sha-ok" }),
          },
        ],
      },
    ],
    [
      "https://api.github.com/repos/memexgarden/memex-v2-preview/deployments/10/statuses?per_page=10",
      { body: [{ state: "success" }] },
    ],
    [
      "https://api.github.com/repos/memexgarden/memex-v2-preview/deployments?environment=release%2Fobsidian&per_page=20&page=1",
      { body: [] },
    ],
  ]);

  const fetchImpl = async (url: string) => {
    const entry = responses.get(url);
    assert.ok(entry, `Unexpected fetch URL: ${url}`);
    return {
      ok: (entry.status ?? 200) < 400,
      status: entry.status ?? 200,
      headers: new Headers(entry.link ? { link: entry.link } : {}),
      text: async () => JSON.stringify(entry.body),
    };
  };

  const state = await readLedger({
    repository: "memexgarden/memex-v2-preview",
    token: "tok",
    targets: ["sdk", "obsidian"],
    fetchImpl,
  });

  assert.deepEqual(state, {
    sdk: { hash: "h-ok", sha: "sha-ok" },
  });
});

test("recordDeployment creates deployment then posts success status", async () => {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    calls.push({
      url,
      method: init.method ?? "GET",
      body: init.body ? JSON.parse(String(init.body)) : null,
    });
    if (calls.length === 1) {
      return {
        ok: true,
        status: 201,
        headers: new Headers(),
        text: async () => JSON.stringify({ id: 555 }),
      };
    }
    return {
      ok: true,
      status: 201,
      headers: new Headers(),
      text: async () => JSON.stringify({ id: 777, state: "success" }),
    };
  };

  const result = await recordDeployment({
    repository: "memexgarden/memex-v2-preview",
    token: "tok",
    targetId: "backend",
    hash: "backend-hash-1",
    sha: "abcdef1234567890",
    fetchImpl,
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[1].method, "POST");
  assert.match(calls[1].url, /\/deployments\/555\/statuses$/);
  assert.deepEqual(result, {
    target: "backend",
    environment: "release/backend",
    deploymentId: 555,
    hash: "backend-hash-1",
    sha: "abcdef1234567890",
  });
});

test("rejects unknown target, bad repository, and missing token", async () => {
  assert.throws(
    () =>
      buildListDeploymentsRequest({
        owner: "memexgarden",
        repo: "memex-v2-preview",
        targetId: "bogus",
        token: "tok",
      }),
    /Unknown release target/,
  );
  await assert.rejects(
    () =>
      readLedger({
        repository: "invalid-repo",
        token: "tok",
        targets: ["sdk"],
      }),
    /GITHUB_REPOSITORY/,
  );
  assert.throws(
    () =>
      buildListDeploymentsRequest({
        owner: "memexgarden",
        repo: "memex-v2-preview",
        targetId: "sdk",
        token: "",
      }),
    /Missing GITHUB_TOKEN/,
  );
});
