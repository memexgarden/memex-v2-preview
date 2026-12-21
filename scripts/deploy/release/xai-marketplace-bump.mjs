/* oxlint-disable no-console */
/* global console, fetch, process */

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_UPSTREAM_REPO = "xai-org/plugin-marketplace";
export const DEFAULT_PLUGIN_REPO = "memexgarden/memex-grok";
export const MARKETPLACE_FILE_PATH = ".grok-plugin/marketplace.json";

const FULL_SHA_PATTERN = /^[0-9a-f]{40}$/;

export function normalizeGitHubRepo(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const httpsMatch = trimmed.match(
    /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i,
  );
  if (httpsMatch) {
    return `${httpsMatch[1]}/${httpsMatch[2]}`.toLowerCase();
  }

  const sshMatch = trimmed.match(
    /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i,
  );
  if (sshMatch) {
    return `${sshMatch[1]}/${sshMatch[2]}`.toLowerCase();
  }

  const slugMatch = trimmed.match(/^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/);
  if (slugMatch) {
    return `${slugMatch[1]}/${slugMatch[2]}`.toLowerCase();
  }

  return null;
}

export function findMarketplaceEntry(marketplace, pluginRepo) {
  const expectedRepo = normalizeGitHubRepo(pluginRepo);
  if (!expectedRepo) {
    throw new Error(`Invalid GitHub plugin repository: ${pluginRepo}`);
  }
  if (!marketplace || !Array.isArray(marketplace.plugins)) {
    throw new Error(
      `Invalid ${MARKETPLACE_FILE_PATH}: expected a plugins array`,
    );
  }

  for (let index = 0; index < marketplace.plugins.length; index += 1) {
    const entry = marketplace.plugins[index];
    const source = entry?.source;
    if (!source || typeof source !== "object") continue;

    const candidate =
      normalizeGitHubRepo(source.url) ?? normalizeGitHubRepo(source.repo);
    if (candidate === expectedRepo) {
      return { index, entry };
    }
  }

  return null;
}

function replaceShaInText(rawJson, { entry, newSha, entryIndex }) {
  const previousSha = entry?.source?.sha;
  if (typeof previousSha === "string" && previousSha.length > 0) {
    // Only replace the sha occurrence belonging to this plugin's source URL so
    // the PR diff against xai-org/plugin-marketplace touches a single line.
    const urlToken =
      typeof entry.source.url === "string"
        ? entry.source.url
        : entry.source.repo;
    const urlPos = urlToken ? rawJson.indexOf(urlToken) : -1;
    if (urlPos >= 0) {
      const shaPattern = new RegExp(`("sha"\\s*:\\s*")${previousSha}(")`);
      const tail = rawJson.slice(urlPos);
      const match = shaPattern.exec(tail);
      if (match) {
        const candidate =
          rawJson.slice(0, urlPos) +
          tail.slice(0, match.index) +
          `${match[1]}${newSha}${match[2]}` +
          tail.slice(match.index + match[0].length);
        try {
          const parsedOriginal = JSON.parse(rawJson);
          const parsedCandidate = JSON.parse(candidate);
          parsedOriginal.plugins[entryIndex].source.sha = newSha;
          if (
            JSON.stringify(parsedOriginal) === JSON.stringify(parsedCandidate)
          ) {
            return candidate;
          }
        } catch {
          // Fall through to full JSON serialization below.
        }
      }
    }
  }

  const parsed = JSON.parse(rawJson);
  parsed.plugins[entryIndex].source.sha = newSha;
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

export function bumpMarketplaceSha(
  rawJson,
  { pluginRepo = DEFAULT_PLUGIN_REPO, sha },
) {
  if (typeof sha !== "string" || !FULL_SHA_PATTERN.test(sha)) {
    throw new Error(
      `xAI marketplace requires a full 40-character lowercase commit SHA, received: ${sha}`,
    );
  }

  const marketplace = JSON.parse(rawJson);
  const found = findMarketplaceEntry(marketplace, pluginRepo);
  if (!found) {
    return { status: "not_listed", pluginRepo };
  }

  const { index, entry } = found;
  const previousSha =
    typeof entry.source?.sha === "string" ? entry.source.sha : null;
  if (previousSha === sha) {
    return {
      status: "up_to_date",
      entryName: entry.name ?? pluginRepo,
      pluginRepo,
      previousSha,
      sha,
    };
  }

  const content = replaceShaInText(rawJson, {
    entry,
    newSha: sha,
    entryIndex: index,
  });

  return {
    status: "updated",
    entryName: entry.name ?? pluginRepo,
    pluginRepo,
    previousSha,
    sha,
    content,
  };
}

export function parseArgs(argv) {
  const args = {
    sha: null,
    pluginRepo: DEFAULT_PLUGIN_REPO,
    upstreamRepo: DEFAULT_UPSTREAM_REPO,
    forkOwner: null,
    version: null,
    marketplaceFile: null,
    dryRun: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    switch (flag) {
      case "--sha":
        args.sha = argv[++index] ?? null;
        break;
      case "--plugin-repo":
        args.pluginRepo = argv[++index] ?? DEFAULT_PLUGIN_REPO;
        break;
      case "--upstream-repo":
        args.upstreamRepo = argv[++index] ?? DEFAULT_UPSTREAM_REPO;
        break;
      case "--fork-owner":
        args.forkOwner = argv[++index] ?? null;
        break;
      case "--version":
        args.version = argv[++index] ?? null;
        break;
      case "--marketplace-file":
        args.marketplaceFile = argv[++index] ?? null;
        break;
      case "--dry-run":
        args.dryRun = true;
        break;
      default:
        throw new Error(`Unknown argument: ${flag}`);
    }
  }

  if (!args.sha) {
    throw new Error("Missing required --sha <40-char-commit-sha> argument");
  }

  return args;
}

async function fetchUpstreamMarketplaceJson({ upstreamRepo, readToken }) {
  const headers = {
    Accept: "application/vnd.github.raw+json",
    "User-Agent": "memex-release-pipeline",
  };
  if (readToken) {
    headers.Authorization = `Bearer ${readToken}`;
  }
  const url = `https://api.github.com/repos/${upstreamRepo}/contents/${MARKETPLACE_FILE_PATH}`;
  const response = await fetch(url, { headers });
  if (!response.ok) {
    throw new Error(
      `Failed to read ${upstreamRepo}/${MARKETPLACE_FILE_PATH}: HTTP ${response.status}`,
    );
  }
  return response.text();
}

function runCommand(command, args, { cwd, env } = {}) {
  return execFileSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function resolveForkOwner({ forkOwner, pluginRepo, token }) {
  if (forkOwner) return forkOwner;
  const normalized = normalizeGitHubRepo(pluginRepo);
  if (normalized) {
    const [owner] = normalized.split("/");
    if (owner) return owner;
  }
  return runCommand("gh", ["api", "user", "--jq", ".login"], {
    env: { GH_TOKEN: token },
  });
}

function openMarketplaceBumpPr({
  upstreamRepo,
  forkOwner,
  pluginRepo,
  entryName,
  previousSha,
  sha,
  version,
  updatedContent,
  token,
}) {
  const shortSha = sha.slice(0, 7);
  const branch = `bump-${entryName}-${shortSha}`;
  const forkName = upstreamRepo.split("/")[1];
  const forkRepo = `${forkOwner}/${forkName}`;
  const ghEnv = { GH_TOKEN: token };

  runCommand(
    "gh",
    ["repo", "fork", upstreamRepo, "--clone=false", "--org", forkOwner],
    { env: ghEnv },
  );

  return mkdtemp(path.join(os.tmpdir(), "xai-marketplace-bump-")).then(
    async (workDir) => {
      try {
        const cloneDir = path.join(workDir, "repo");
        runCommand(
          "git",
          [
            "clone",
            "--depth",
            "1",
            `https://x-access-token:${token}@github.com/${upstreamRepo}.git`,
            cloneDir,
          ],
          { env: ghEnv },
        );
        runCommand("git", ["checkout", "-b", branch], { cwd: cloneDir });
        await writeFile(
          path.join(cloneDir, MARKETPLACE_FILE_PATH),
          updatedContent,
        );

        // xAI's marketplace CI requires regenerating and validating plugin-index.json.
        if (existsSync(path.join(cloneDir, "scripts/generate-plugin-index.py"))) {
          runCommand("python3", ["scripts/generate-plugin-index.py"], {
            cwd: cloneDir,
          });
        }
        if (existsSync(path.join(cloneDir, "scripts/validate-catalog.py"))) {
          runCommand("python3", ["scripts/validate-catalog.py"], {
            cwd: cloneDir,
          });
        }
        if (existsSync(path.join(cloneDir, "scripts/generate-plugin-index.py"))) {
          runCommand(
            "python3",
            ["scripts/generate-plugin-index.py", "--check"],
            { cwd: cloneDir },
          );
        }

        runCommand("git", ["config", "user.name", "github-actions[bot]"], {
          cwd: cloneDir,
        });
        runCommand(
          "git",
          [
            "config",
            "user.email",
            "41898282+github-actions[bot]@users.noreply.github.com",
          ],
          { cwd: cloneDir },
        );
        runCommand("git", ["add", "-A"], { cwd: cloneDir });

        const versionSuffix = version ? ` (${version})` : "";
        const title = `Bump ${entryName} to ${shortSha}${versionSuffix}`;
        const body = [
          `Updates \`${entryName}\` (\`${pluginRepo}\`) in \`${MARKETPLACE_FILE_PATH}\`.`,
          "",
          `- Previous SHA: \`${previousSha ?? "none"}\``,
          `- New SHA: \`${sha}\``,
          ...(version ? [`- Plugin version: \`${version}\``] : []),
        ].join("\n");

        runCommand("git", ["commit", "-m", title], { cwd: cloneDir });
        runCommand(
          "git",
          [
            "push",
            "--force",
            `https://x-access-token:${token}@github.com/${forkRepo}.git`,
            `HEAD:refs/heads/${branch}`,
          ],
          { cwd: cloneDir },
        );

        const existingJson = runCommand(
          "gh",
          [
            "pr",
            "list",
            "--repo",
            upstreamRepo,
            "--state",
            "open",
            "--head",
            `${forkOwner}:${branch}`,
            "--json",
            "url",
          ],
          { env: ghEnv },
        );
        const existing = JSON.parse(existingJson);
        if (existing.length > 0) {
          return { status: "pr_updated", prUrl: existing[0].url, branch };
        }

        const prUrl = runCommand(
          "gh",
          [
            "pr",
            "create",
            "--repo",
            upstreamRepo,
            "--head",
            `${forkOwner}:${branch}`,
            "--base",
            "main",
            "--title",
            title,
            "--body",
            body,
          ],
          { env: ghEnv },
        );
        return { status: "pr_opened", prUrl, branch };
      } finally {
        await rm(workDir, { recursive: true, force: true });
      }
    },
  );
}

export async function bumpXaiMarketplace(options) {
  const {
    sha,
    pluginRepo = DEFAULT_PLUGIN_REPO,
    upstreamRepo = DEFAULT_UPSTREAM_REPO,
    forkOwner = null,
    version = null,
    marketplaceFile = null,
    dryRun = false,
    env = process.env,
  } = options;

  const readToken =
    env.XAI_MARKETPLACE_PR_TOKEN || env.GITHUB_TOKEN || undefined;
  const rawJson = marketplaceFile
    ? await readFile(marketplaceFile, "utf8")
    : await fetchUpstreamMarketplaceJson({ upstreamRepo, readToken });

  const result = bumpMarketplaceSha(rawJson, { pluginRepo, sha });
  if (result.status === "not_listed") {
    console.log(
      `Plugin ${pluginRepo} is not listed in ${upstreamRepo}/${MARKETPLACE_FILE_PATH}; skipping bump PR (first listing is manual).`,
    );
    return result;
  }

  if (result.status === "up_to_date") {
    console.log(
      `Plugin ${result.entryName} in ${upstreamRepo} is already pinned to ${sha}.`,
    );
    return result;
  }

  if (dryRun) {
    console.log(
      `[dry-run] Would bump ${result.entryName} in ${upstreamRepo} from ${result.previousSha ?? "none"} to ${sha}.`,
    );
    return { ...result, dryRun: true };
  }

  const prToken = env.XAI_MARKETPLACE_PR_TOKEN;
  if (!prToken) {
    throw new Error(
      `Missing XAI_MARKETPLACE_PR_TOKEN secret required to open a PR against ${upstreamRepo}.`,
    );
  }

  const resolvedForkOwner = resolveForkOwner({
    forkOwner,
    pluginRepo,
    token: prToken,
  });
  const prResult = await openMarketplaceBumpPr({
    upstreamRepo,
    forkOwner: resolvedForkOwner,
    pluginRepo,
    entryName: result.entryName,
    previousSha: result.previousSha,
    sha: result.sha,
    version,
    updatedContent: result.content,
    token: prToken,
  });

  console.log(
    `Opened xAI marketplace bump PR for ${result.entryName} (${sha.slice(0, 7)}): ${prResult.prUrl}`,
  );
  return { ...result, ...prResult };
}

const isEntrypoint =
  process.argv[1] != null &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const parsed = parseArgs(process.argv.slice(2));
  await bumpXaiMarketplace(parsed);
}
