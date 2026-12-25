// A seeded namespace's data, saved once in the primary checkout, from which new
// namespaces of every worktree start. APFS clones share its disk space until a
// namespace changes a block, so a namespace costs its own changes only.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { buildInputHash } from "./build-inputs.ts";
import { parseEnvFile } from "./env-file.mjs";
import { processAlive, withFolderLock } from "./folder-lock.mjs";
import { cloneDirectory, log, repoRoot } from "./namespace-build.mjs";
import { primaryCheckout } from "./primary-checkout.mjs";

// Raise when what a snapshot holds changes, so each one is made again.
const snapshotVersion = 2;
// The seeded pages are live web pages, which tests compare with the live page.
const maxAgeMs = 7 * 24 * 60 * 60 * 1000;
// Without these lines the launcher takes the versions of the checkout it runs in.
const checkoutVersions =
  /^MEMEX_(SERVER_VERSION|MIN_EXTENSION_VERSION|RECOMMENDED_EXTENSION_VERSION|COMPATIBILITY_RECORD_ID)=.*\n/gm;
const savedFiles = [".env", "generated-secrets.env", "seed.json"];

async function providerStripeKey(home) {
  const file = path.join(home, "provider-keys.env");
  if (!existsSync(file)) return null;
  const keys = parseEnvFile(await readFile(file, "utf8"));
  // Without this key `up` does not seed.
  return keys.STRIPE_SECRET_KEY ?? null;
}

/**
 * Where the snapshot for this checkout's schema and seed catalog belongs.
 * Null when there can be none: only APFS clones make a copy free, and the
 * seeded accounts are customers of one Stripe test account.
 */
export async function snapshotDirectory(home) {
  if (process.platform !== "darwin") return null;
  const stripeKey = await providerStripeKey(home);
  if (!stripeKey) return null;
  const account = createHash("sha256").update(stripeKey).digest("hex");
  const key = await buildInputHash({
    repoRoot,
    prefix: `snapshot ${snapshotVersion}\0${account}\0`,
    paths: [
      "server/database",
      "server/launcher/manifest.json",
      "server/launcher/prepare.mjs",
      "testing/e2e/captures/openrouter-models.json",
      "testing/e2e/fake-openrouter",
      "testing/e2e/seed-catalog.json",
    ],
  });
  return path.join(
    primaryCheckout(repoRoot),
    ".cache/e2e-seeded",
    key.slice(0, 16),
  );
}

async function pruneSnapshots(root) {
  if (!existsSync(root)) return;
  for (const entry of await readdir(root)) {
    // saveSnapshot adds its process ID to the name until the copy is complete.
    const pid = Number(entry.split(".")[1] ?? 0);
    if (pid) {
      if (!processAlive(pid)) {
        await rm(path.join(root, entry), { recursive: true, force: true });
      }
      continue;
    }
    const seed = JSON.parse(
      await readFile(path.join(root, entry, "seed.json"), "utf8"),
    );
    if (Date.now() - Date.parse(seed.seededAt) > maxAgeMs) {
      await rm(path.join(root, entry), { recursive: true, force: true });
    }
  }
}

// Namespaces can start at the same time. One must not replace or delete the
// snapshot that another one copies or saves.
function withSnapshotLock(directory, fn) {
  return withFolderLock(`${path.dirname(directory)}.lock`, fn);
}

export function restoreSnapshot(options) {
  return withSnapshotLock(options.directory, () => restore(options));
}

/** Saves a stopped namespace. `envFile` is its .env without provider keys. */
export function saveSnapshot(options) {
  return withSnapshotLock(options.directory, () => save(options));
}

async function restore({ home, directory }) {
  await pruneSnapshots(path.dirname(directory));
  if (!existsSync(directory)) return false;
  // `up` takes a home with a data folder for a complete namespace, so that
  // folder gets its name last.
  const staging = path.join(home, "data.restoring");
  await cloneDirectory(path.join(directory, "data"), staging);
  for (const name of savedFiles) {
    await writeFile(
      path.join(home, name),
      await readFile(path.join(directory, name)),
      { mode: 0o600 },
    );
  }
  await rename(staging, path.join(home, "data"));
  log(`Started from the seeded data in ${directory}`);
  return true;
}

async function restRequest(info, query, init = {}) {
  const env = parseEnvFile(await readFile(info.envFile, "utf8"));
  const response = await fetch(new URL(`/api/v1/rest/${query}`, info.apiUrl), {
    ...init,
    headers: {
      "x-memex-key": env.MEMEX_SERVICE_ROLE_KEY,
      authorization: `Bearer ${env.MEMEX_SERVICE_ROLE_KEY}`,
      "content-type": "application/json",
    },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(
      `${init.method ?? "GET"} ${query} failed: ${response.status} ${await response.text()}`,
    );
  }
  return response;
}

/**
 * Waits until the seeded pages are summarized and embedded, which goes on after
 * seeding. False when that failed or takes too long: each namespace from such a
 * snapshot would do, and pay for, the missing work again.
 */
export async function seededPagesProcessed(info, timeoutMs = 5 * 60 * 1000) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const response = await restRequest(
      info,
      // A highlight stays in the auto-tagging stage for ever (memex-1l4), so
      // only the stages up to indexing count as unfinished.
      "content_processing_requests?select=overall_status,last_error_message&or=(overall_status.eq.failed,and(overall_status.neq.completed,indexing_status.in.(pending,running)))",
    );
    const open = await response.json();
    if (open.length === 0) return true;
    const failed = open.find((request) => request.overall_status === "failed");
    if (failed || Date.now() > deadline) {
      log(
        `Did not save the seeded data for the next namespaces: ${
          failed
            ? `processing a page failed (${failed.last_error_message})`
            : `${open.length} page(s) are still being processed`
        }`,
      );
      return false;
    }
    await delay(1000);
  }
}

// The workers refuse a database that is bound to a Qdrant address other than
// their own. A snapshot holds the database and its index, but no address: the
// workers of each namespace bind their own on the first start.
export async function unbindSearchIndex(info) {
  await restRequest(info, "qdrant_search_sync_settings?id=is.true", {
    method: "PATCH",
    body: JSON.stringify({ sync_target: null }),
  });
}

async function save({ home, directory, envFile }) {
  const staging = `${directory}.${process.pid}`;
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true, mode: 0o700 });
  await cloneDirectory(path.join(home, "data"), path.join(staging, "data"));
  // The Realtime tenant holds the namespace's Postgres port. Without this
  // marker, prepare writes the tenant again.
  await rm(
    path.join(staging, "data/postgres/pgdata/.realtime-restricted-login"),
  );
  for (const name of savedFiles) {
    await writeFile(
      path.join(staging, name),
      name === ".env"
        ? envFile.replace(checkoutVersions, "")
        : await readFile(path.join(home, name)),
      { mode: 0o600 },
    );
  }
  await rm(directory, { recursive: true, force: true });
  await rename(staging, directory);
  log(`Saved the seeded data in ${directory} for the next namespaces`);
}
