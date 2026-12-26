/* oxlint-disable no-console */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertKnownTargetId, RELEASE_TARGET_IDS } from "./targets.mjs";

const DEFAULT_API_BASE_URL = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";

/**
 * The part of `fetch` that this module uses.
 *
 * @typedef {(
 *   url: string,
 *   init: RequestInit,
 * ) => Promise<Pick<Response, "ok" | "status" | "headers" | "text">>} FetchImpl
 */

export function deploymentEnvironmentName(targetId) {
  assertKnownTargetId(targetId);
  return `release/${targetId}`;
}

export function parseRepository(repository) {
  if (typeof repository !== "string" || !repository.includes("/")) {
    throw new Error(
      `GITHUB_REPOSITORY must be "owner/repo", received "${repository ?? ""}"`,
    );
  }
  const parts = repository.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(
      `GITHUB_REPOSITORY must be "owner/repo", received "${repository}"`,
    );
  }
  return { owner: parts[0], repo: parts[1] };
}

export function buildGitHubHeaders(token, { hasBody = false } = {}) {
  if (!token) {
    throw new Error("Missing GITHUB_TOKEN for GitHub Deployments API.");
  }
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
    "User-Agent": "memex-release-ledger",
    ...(hasBody ? { "Content-Type": "application/json" } : {}),
  };
}

export function buildListDeploymentsRequest({
  apiBaseUrl = DEFAULT_API_BASE_URL,
  owner,
  repo,
  targetId,
  token,
  perPage = 20,
  page = 1,
}) {
  const environment = deploymentEnvironmentName(targetId);
  const url = `${apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/deployments?environment=${encodeURIComponent(environment)}&per_page=${perPage}&page=${page}`;
  return {
    url,
    init: {
      method: "GET",
      headers: buildGitHubHeaders(token),
    },
  };
}

export function buildListDeploymentStatusesRequest({
  apiBaseUrl = DEFAULT_API_BASE_URL,
  owner,
  repo,
  deploymentId,
  token,
  perPage = 10,
}) {
  const url = `${apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/deployments/${encodeURIComponent(String(deploymentId))}/statuses?per_page=${perPage}`;
  return {
    url,
    init: {
      method: "GET",
      headers: buildGitHubHeaders(token),
    },
  };
}

export function buildCreateDeploymentRequest({
  apiBaseUrl = DEFAULT_API_BASE_URL,
  owner,
  repo,
  targetId,
  hash,
  sha,
  token,
}) {
  const environment = deploymentEnvironmentName(targetId);
  if (!hash || typeof hash !== "string") {
    throw new Error(`Missing hash for release target "${targetId}"`);
  }
  if (!sha || typeof sha !== "string") {
    throw new Error(`Missing sha for release target "${targetId}"`);
  }
  const url = `${apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/deployments`;
  return {
    url,
    init: {
      method: "POST",
      headers: buildGitHubHeaders(token, { hasBody: true }),
      body: JSON.stringify({
        ref: sha,
        environment,
        auto_merge: false,
        required_contexts: [],
        transient_environment: false,
        production_environment: true,
        payload: { hash, sha },
        description: `Release ${targetId} at ${sha.slice(0, 12)}`,
      }),
    },
  };
}

/**
 * @param {{
 *   apiBaseUrl?: string,
 *   owner: string,
 *   repo: string,
 *   deploymentId: number,
 *   targetId: string,
 *   hash: string,
 *   token: string,
 *   logUrl?: string | null,
 * }} options
 */
export function buildCreateDeploymentStatusRequest({
  apiBaseUrl = DEFAULT_API_BASE_URL,
  owner,
  repo,
  deploymentId,
  targetId,
  hash,
  token,
  logUrl = null,
}) {
  const environment = deploymentEnvironmentName(targetId);
  const url = `${apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/deployments/${encodeURIComponent(String(deploymentId))}/statuses`;
  return {
    url,
    init: {
      method: "POST",
      headers: buildGitHubHeaders(token, { hasBody: true }),
      body: JSON.stringify({
        state: "success",
        environment,
        auto_inactive: true,
        description: `Released ${targetId} (${hash.slice(0, 12)})`,
        ...(logUrl ? { log_url: logUrl } : {}),
      }),
    },
  };
}

export function parseDeploymentPayload(payload) {
  if (payload == null) return null;
  if (typeof payload === "string") {
    try {
      const parsed = JSON.parse(payload);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  }
  return typeof payload === "object" ? payload : null;
}

export function extractNextLink(linkHeader) {
  if (!linkHeader || typeof linkHeader !== "string") return null;
  for (const part of linkHeader.split(",")) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="next"/);
    if (match) return match[1];
  }
  return null;
}

async function fetchJson(fetchImpl, url, init) {
  const response = await fetchImpl(url, init);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `GitHub API ${init.method ?? "GET"} ${url} failed (${response.status}): ${text.slice(0, 500)}`,
    );
  }
  return {
    data: text ? JSON.parse(text) : null,
    headers: response.headers,
  };
}

export async function readTargetLiveState({
  apiBaseUrl = DEFAULT_API_BASE_URL,
  owner,
  repo,
  token,
  targetId,
  fetchImpl = globalThis.fetch,
  maxPages = 5,
}) {
  let nextUrl = buildListDeploymentsRequest({
    apiBaseUrl,
    owner,
    repo,
    targetId,
    token,
  }).url;
  const headers = buildGitHubHeaders(token);

  for (let page = 0; page < maxPages && nextUrl; page += 1) {
    const { data: deployments, headers: resHeaders } = await fetchJson(
      fetchImpl,
      nextUrl,
      { method: "GET", headers },
    );
    if (!Array.isArray(deployments) || deployments.length === 0) {
      return null;
    }

    for (const deployment of deployments) {
      const statusReq = buildListDeploymentStatusesRequest({
        apiBaseUrl,
        owner,
        repo,
        deploymentId: deployment.id,
        token,
      });
      const { data: statuses } = await fetchJson(
        fetchImpl,
        statusReq.url,
        statusReq.init,
      );
      if (!Array.isArray(statuses) || statuses.length === 0) {
        continue;
      }
      if (statuses[0]?.state !== "success") {
        continue;
      }
      const payload = parseDeploymentPayload(deployment.payload);
      if (typeof payload?.hash !== "string" || !payload.hash) {
        continue;
      }
      return {
        hash: payload.hash,
        sha:
          typeof payload.sha === "string" && payload.sha
            ? payload.sha
            : deployment.sha,
      };
    }

    nextUrl = extractNextLink(resHeaders?.get?.("link") ?? null);
  }

  return null;
}

/**
 * @param {{
 *   apiBaseUrl?: string,
 *   repository?: string,
 *   token?: string,
 *   targets?: string[],
 *   fetchImpl?: FetchImpl,
 * }} [options]
 */
export async function readLedger({
  apiBaseUrl = DEFAULT_API_BASE_URL,
  repository = process.env.GITHUB_REPOSITORY,
  token = process.env.GITHUB_TOKEN,
  targets = RELEASE_TARGET_IDS,
  fetchImpl = globalThis.fetch,
} = {}) {
  const { owner, repo } = parseRepository(repository);
  const entries = await Promise.all(
    targets.map(async (targetId) => {
      assertKnownTargetId(targetId);
      const state = await readTargetLiveState({
        apiBaseUrl,
        owner,
        repo,
        token,
        targetId,
        fetchImpl,
      });
      return [targetId, state];
    }),
  );

  const ledger = {};
  for (const [targetId, state] of entries) {
    if (state) {
      ledger[targetId] = state;
    }
  }
  return ledger;
}

/**
 * @param {{
 *   apiBaseUrl?: string,
 *   repository?: string,
 *   token?: string,
 *   targetId: string,
 *   hash: string,
 *   sha: string,
 *   logUrl?: string | null,
 *   fetchImpl?: FetchImpl,
 * }} options
 */
export async function recordDeployment({
  apiBaseUrl = DEFAULT_API_BASE_URL,
  repository = process.env.GITHUB_REPOSITORY,
  token = process.env.GITHUB_TOKEN,
  targetId,
  hash,
  sha,
  logUrl = null,
  fetchImpl = globalThis.fetch,
}) {
  const { owner, repo } = parseRepository(repository);
  const createReq = buildCreateDeploymentRequest({
    apiBaseUrl,
    owner,
    repo,
    targetId,
    hash,
    sha,
    token,
  });
  const { data: deployment } = await fetchJson(
    fetchImpl,
    createReq.url,
    createReq.init,
  );
  if (!deployment?.id) {
    throw new Error(
      `GitHub Deployments API did not return a deployment id for ${targetId}`,
    );
  }

  const statusReq = buildCreateDeploymentStatusRequest({
    apiBaseUrl,
    owner,
    repo,
    deploymentId: deployment.id,
    targetId,
    hash,
    token,
    logUrl,
  });
  await fetchJson(fetchImpl, statusReq.url, statusReq.init);

  return {
    target: targetId,
    environment: deploymentEnvironmentName(targetId),
    deploymentId: deployment.id,
    hash,
    sha,
  };
}

function defaultRunLogUrl() {
  const serverUrl = process.env.GITHUB_SERVER_URL;
  const repository = process.env.GITHUB_REPOSITORY;
  const runId = process.env.GITHUB_RUN_ID;
  if (serverUrl && repository && runId) {
    return `${serverUrl}/${repository}/actions/runs/${runId}`;
  }
  return null;
}

function parseCliArgs(argv) {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h") {
    return { command: "help" };
  }
  if (command !== "read" && command !== "record") {
    throw new Error(`Unknown ledger command "${command}". Use "read" or "record".`);
  }

  const parsed = {
    command,
    target: null,
    targets: null,
    hash: null,
    sha: null,
  };
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === "--target") {
      parsed.target = rest[++index] ?? null;
    } else if (arg === "--targets") {
      parsed.targets = (rest[++index] ?? "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
    } else if (arg === "--hash") {
      parsed.hash = rest[++index] ?? null;
    } else if (arg === "--sha") {
      parsed.sha = rest[++index] ?? null;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return parsed;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.command === "help") {
    console.error(
      "Usage:\n  node scripts/deploy/release/ledger.mjs read [--targets <id,id>]\n  node scripts/deploy/release/ledger.mjs record --target <id> --hash <hash> --sha <sha>",
    );
    process.exit(0);
  }
  if (args.command === "read") {
    const state = await readLedger(
      args.targets ? { targets: args.targets } : {},
    );
    console.log(JSON.stringify(state, null, 2));
  } else {
    const result = await recordDeployment({
      targetId: args.target,
      hash: args.hash,
      sha: args.sha,
      logUrl: defaultRunLogUrl(),
    });
    console.log(JSON.stringify(result, null, 2));
  }
}
